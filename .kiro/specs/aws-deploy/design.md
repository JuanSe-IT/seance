# Design: aws-deploy (public deployment on AWS)

## Overview
Séance runs as ONE container image that serves the legacy target "Registro Civil 1999" and, once they exist, the dashboard and the MCP endpoint (Streamable HTTP). This design puts that image on a public HTTPS URL on AWS with a small CloudFormation template, one command to deploy, one to verify and one to tear down.

The deployment is designed to stay up for a long, unattended operating window (continuous operation through the end of January 2027) at a predictable cost that fits the AWS Free plan credits. Every limit that protects availability is explicit: CPU credits, memory, disk, log size, request rate, stored records and concurrent browser executions.

Two phases share the same infrastructure:
- **Phase 1:** the image serves the legacy app only.
- **Phase 2:** the image also serves the dashboard and the MCP endpoint. Only the image and the runtime limits change; the template does not.

## Architecture

```
 Browser / MCP client
        |  HTTPS (default *.cloudfront.net certificate)
        v
 Amazon CloudFront distribution  (no caching, all methods, HTTP->HTTPS redirect)
        |  HTTP :80, only from CloudFront origin-facing IP ranges
        v
 Elastic IP -> EC2 instance (Amazon Linux 2023, 2 GB, CPU credits "standard")
        |  systemd unit "seance" -> docker run (memory capped, logs to CloudWatch)
        v
 Container: Node.js app on :3000 (legacy app; later dashboard + MCP runtime + Chromium)

 Source bundle (git archive of a commit) -> private S3 bucket -> instance builds the image
 SSM Run Command: deploy / redeploy      SSM Session Manager: shell access (no SSH)
 CloudWatch alarms: system check -> recover, instance check -> reboot, both -> SNS email
 AWS Budgets: monthly gross cost (credits excluded) -> email
```

### Resources (all in `deploy/aws/template.yaml`, Region us-east-2 by default)

| Resource | Purpose | Key settings |
|---|---|---|
| `SourceBucket` (S3) | Holds source bundles | Block all public access, SSE-S3 (no KMS key), no versioning, `BucketOwnerEnforced`, lifecycle deletes bundles after 7 days |
| `InstanceRole` + profile | Identity of the instance | `AmazonSSMManagedInstanceCore`; `s3:GetObject` on `bundles/*` of this bucket only; `ssm:GetParameter` on its own origin-secret parameter only; `logs:CreateLogStream`, `logs:PutLogEvents` on this log group only |
| `AppLogGroup` | Container logs | Retention 14 days |
| `InstanceSecurityGroup` | Network boundary | Ingress TCP 80 only from the CloudFront origin-facing managed prefix list; egress TCP 80/443 only |
| `Instance` (EC2) | Runs the container | AL2023 AMI from the public SSM parameter; `t3.small` default; `CreditSpecification: standard`; IMDSv2 required, hop limit 1; 20 GB gp3 encrypted root volume; no key pair |
| `ElasticIp` + association | Stable origin address | Origin DNS name derived from the IP |
| `AlertTopic` (SNS) + email subscription | Notifications | Email passed as a parameter at deploy time, never committed |
| `SystemRecoverAlarm` | Hardware/host failure | `StatusCheckFailed_System` for 2 x 1 min -> EC2 recover action + SNS |
| `InstanceRebootAlarm` | Guest OS hang | `StatusCheckFailed_Instance` for 3 x 1 min -> EC2 reboot action + SNS |
| `Distribution` (CloudFront) | Public HTTPS URL | Origin protocol HTTP only, port 80; origin read timeout 60 s, keep-alive 5 s; viewer policy redirect-to-https; all 7 methods; managed `CachingDisabled` and `AllViewerExceptHostHeader` policies; HTTP/2 and HTTP/3; price class All; adds the `X-Seance-Origin` header with the origin secret to every origin request |
| `OriginSecretParameter` (SSM, String) | Origin secret for the instance | `/seance/<stack>/origin-secret`; value from the NoEcho `OriginSecret` parameter |
| `CostBudget` (AWS Budgets) | Cost guardrail | Monthly COST budget, `IncludeCredit: false`, alerts at 50%, 80% and 100% actual and 100% forecasted |

Every resource has an explicit `DeletionPolicy: Delete`, so teardown never leaves retained resources behind. The source bucket is emptied by the teardown script before the stack is deleted.

Every resource carries the tags `Project=seance` and `Environment=demo` (stack-level tags plus explicit tags where a resource does not inherit them). Outputs: `PublicUrl`, `InstanceId`, `SourceBucketName`, `AppLogGroupName`. No output or tracked file contains an account ID.

### Parameters

| Parameter | Default | Notes |
|---|---|---|
| `InstanceType` | `t3.small` | Allowed: `t3.small`, `t4g.small` (arm64, only after the image is verified on arm64), `c7i-flex.large` (4 GB, only if measurements require it) |
| `AlertEmail` | none (required) | Receives alarms and budget alerts; must be confirmed once by email |
| `MonthlyBudgetUsd` | `25` | Expected gross cost is about 19-20 USD per month (t3.small about 15.20, Elastic IP about 3.65, EBS about 1.60) |
| `VpcId` | none (required) | Default VPC of the Region, resolved by the deploy script; the instance uses its default subnet |
| `CloudFrontPrefixListId` | none (required) | Resolved by the deploy script from the Region's `com.amazonaws.global.cloudfront.origin-facing` list |
| `AmiX86`, `AmiArm64` | AL2023 public SSM paths | The template picks the AMI from the instance type, so architecture and AMI cannot mismatch |
| `OriginSecret` (NoEcho) | none (required) | 64 hex characters generated by the deploy script on first create and kept on updates; never committed or printed |

## Component Design

### 1. Host configuration (`deploy/aws/host/`)
Host configuration lives in the repository and ships inside the source bundle, so it is versioned and reviewable. EC2 user data stays minimal: install Docker, enable the SSM agent (preinstalled on AL2023), and stop. Everything else is applied by `install.sh`, which the deploy command runs. It is idempotent: running it twice leaves the host unchanged.

`install.sh` does the following:
- **Swap:** creates a 2 GB swap file once and enables it at boot (`vm.swappiness=10`). Swap keeps a memory spike from killing the host; it is a safety margin, not capacity.
- **Docker daemon:** default log driver `awslogs` to `AppLogGroup` with `mode=non-blocking`, `max-buffer-size=4m`; `live-restore: true` so a Docker daemon restart keeps the container running.
- **journald:** `SystemMaxUse=200M` so system logs cannot fill the disk.
- **Security updates:** `dnf-automatic` applies security updates daily without rebooting. Kernel updates take effect on the next reboot or recovery.
- **One restart mechanism:** Docker's own restart policy is not used, because two supervisors (Docker and systemd) acting on the same container can race. systemd owns restarts, and the container runs with `--rm`.
- **systemd unit `seance.service`:** runs `docker run --rm --name seance -p 80:3000 --init --memory 1536m --memory-swap 2048m --pids-limit 512 --cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp --env-file /etc/seance/app.env -e NODE_OPTIONS=--max-old-space-size=512 seance:current`, with `Restart=always`, `RestartSec=5`, `StartLimitIntervalSec=0`. systemd, not Docker's restart policy, owns restarts, so one mechanism decides. `SEANCE_ENABLE_RESET` is never passed.
- **Watchdog `seance-watchdog.timer`:** every 60 s, `curl -fsS --max-time 10 http://127.0.0.1/`. After 3 consecutive failures it restarts `seance.service` and logs the event. This catches a process that is alive but not answering, which the restart policy alone does not.
- **Image cleanup:** keeps `seance:current` and `seance:previous` and prunes older images and build cache weekly.

The SSM deploy command sent by `deploy.ts` downloads the bundle from S3 and verifies its SHA-256 with `sha256sum -c` before extracting it into `/opt/seance/releases/<commit>`. A mismatch aborts without changing anything. It then runs `deploy.sh <release-dir> <log-group> <region>` from the extracted release:
1. Run `install.sh` from the release.
2. Build `seance:candidate` from the release's `Dockerfile`. A failed build stops here and leaves the running image untouched.
3. Retag `current` to `previous` and `candidate` to `current`, then restart `seance.service`.
4. Poll `http://127.0.0.1/` for up to 90 s. On failure, retag `previous` to `current`, restart, and exit non-zero (automatic rollback).
5. Keep the last 3 release directories and prune dangling images.

Releases live only in `/opt/seance/releases`; `deploy.sh` refuses any release directory that is not a direct child of it, and never prunes the release being deployed. It holds a lock file while it runs, and the watchdog skips its checks while the lock exists or before a first image exists. `deploy.sh` reads the origin secret from SSM into `/etc/seance/app.env` (mode 600, never printed), and every health check sends the header. The prune unit treats build-cache cleanup as best effort.

### 2. Operator scripts (`deploy/aws/scripts/`)
The scripts are TypeScript run directly by Node.js 24 (type stripping, no build step and no new dependency). They call the AWS CLI with the profile from `AWS_PROFILE`, so authentication is always the browser-based `aws login` session and never stored keys. All of them print what they will do and exit non-zero on failure.

- **`deploy.ts --email <address> [--instance-type t3.small]`:**
  1. Run `cfn-lint`.
  2. Resolve the CloudFront prefix list.
  3. Run `aws cloudformation deploy` with tags.
  4. Run `git archive` on the chosen commit (default `HEAD`), which bundles only committed, tracked files. Uncommitted changes are reported and never deployed.
  5. Upload the bundle to S3 and send the SSM deploy command, then wait for it.
  6. Print `PublicUrl`.
- **`smoke.ts [--url <PublicUrl>]`:** runs the public checks of Properties 4 to 6 and prints `PASS`/`FAIL` per check. It also prints the remaining Free plan credits (`aws freetier get-account-plan-state`) and warns when they fall below 40 USD.
- **`teardown.ts --stack <name> --yes`:** (refuses to run without `--yes`) empties the source bucket, deletes the stack, waits for completion, then lists any resource still tagged `Project=seance` through the Resource Groups Tagging API and fails if one remains.

### 3. Public hardening in the legacy app (`apps/legacy`)
A public, free demo must not be easy to take down, even by accident. These changes are small and on by default only where they cannot affect tests:
- **Record cap:** `SEANCE_MAX_RECORDS` (default 1000 created records, seeds excluded). When the cap is reached, the oldest created record is evicted; seed records are never evicted. Create keeps working forever and the newest record is always findable, so the create-then-search flow holds on the public URL (D-6).
- **Rate limit:** an in-memory fixed-window limiter (about 40 lines, no dependency) keyed by client IP. Defaults: 30 POST requests and 300 GET requests per minute per IP. Over the limit, the app answers 429 with a plain error page and a `Retry-After` header. Expired windows are swept so the limiter's own memory stays bounded (at most 10,000 tracked IPs; the oldest are dropped first).
- **Client IP:** `trust proxy` is enabled only when `SEANCE_TRUST_PROXY=1`, which the systemd unit sets. Behind CloudFront, Express then takes the IP that CloudFront appends to `X-Forwarded-For`. Exactly one proxy hop is trusted (`trust proxy` = 1), never `true`, so a forged left-most `X-Forwarded-For` entry cannot change the client IP. This is safe because only CloudFront can reach the app.
- **Origin secret:** when `SEANCE_ORIGIN_SECRET` is set, every request without a matching `X-Seance-Origin` header gets 403. This blocks requests that reach the instance through some other CloudFront distribution.
- **Request limits:** `express.urlencoded({ limit: '16kb' })` (413 above it, rendered by the error handler as a client error, not a 500); `server.requestTimeout = 30000` and `server.headersTimeout = 15000`.
- **Health route:** `GET /healthz` answers 200 `ok` with no data. It is mounted before the origin secret check and the rate limiter, so the Docker health check, `deploy.sh` and the watchdog never need the secret and no secret appears on a command line.
- **Fail-closed secret:** the unit sets `SEANCE_REQUIRE_ORIGIN_SECRET=1`; the app then refuses to start unless `SEANCE_ORIGIN_SECRET` has at least 32 characters. An empty `/etc/seance/app.env` stops the app instead of leaving it open.
- **Rate limit switch:** the limiter runs only with `SEANCE_RATE_LIMIT=1`, which the unit sets. Tests and local runs leave it off because all their requests come from one address.

### 4. Phase 2 runtime limits (constraints on the MCP runtime, verified when it exists)
- At most 2 concurrent browser executions; further calls wait in a queue of at most 10. Beyond that, the call fails fast with a typed `BUSY` error instead of exhausting memory.
- Per-call timeout 25 s, below CloudFront's 60 s origin read timeout, so a slow call returns an error instead of a gateway timeout.
- One Chromium browser process reused across calls, with a fresh context per call (closed in `finally`). The browser is relaunched if it disconnects.
- The MCP endpoint answers tool calls with plain JSON responses (the Streamable HTTP transport's JSON response mode) instead of event streams, so CloudFront's origin timeout applies to one short request per call.
- The container gets shared memory for Chromium: `--shm-size=1g` is the starting value, confirmed or reduced to 512 MB by measurement. The memory cap is re-measured with it. If peak RSS under 2 concurrent calls exceeds 1.3 GB, the instance type changes (parameter only) rather than raising limits blindly.
- Streamable HTTP through CloudFront is verified by an end-to-end test (`initialize`, `tools/list`, one `tools/call`). If streaming responses fail through CloudFront, the fallback is to terminate TLS on the instance; the rest of the design is unchanged.

### 5. Phase 2: one process, one public port (`apps/server`)
- **Listeners:** the combined entry runs the legacy app on `127.0.0.1:3000` without hardening (the browser target named by the manifest, as in local development), the MCP runtime on `127.0.0.1:3100`, and the public gateway on `0.0.0.0:8080`. The unit publishes only 8080, as host port 80.
- **Gateway order:** `GET /healthz`, then the origin secret check (fail-closed), then `POST /mcp` with its own rate limit (120 POST per minute per client, because one tool call is several requests), then the general rate limit, the dashboard's static files at `/`, and the legacy routes at their absolute paths (`/records/*`). Public MCP clients therefore reach `/mcp` only through the distribution, which adds the secret. The origin secret header is not forwarded to the runtime.
- **Forwarding instead of an in-process handler:** the runtime package exposes its HTTP transport as a server, so the gateway streams `/mcp` to it over loopback. The runtime keeps its own limits (64 KiB body, 2 concurrent calls, queue 8, 45 s per call).
- **Shared port across image generations:** the unit sets `PORT=8080` (read by the legacy-only image) and `PUBLIC_PORT=8080` (read by the combined image). Automatic rollback to the previous image keeps working across the switch.
- **Chromium sandbox (D-12):** Chromium's own sandbox does not start under Docker's default seccomp profile with the container's hardening flags (every navigation fails). A custom seccomp profile would mean maintaining a profile file and re-testing it, so the decision is `SEANCE_CHROMIUM_SANDBOX=0`. Chromium runs as a non-root user in a container with no capabilities, `no-new-privileges` and a read-only root filesystem, and it can reach only the manifest's origin through the runtime's confined proxy. A custom profile is the next step if untrusted targets are ever scanned on the hosted version.
- **Shared memory:** `--shm-size 256m`, from the measurement of 2 concurrent browsers (about 350 MB including the app, within the 1536 MB cap).
## Capacity and cost

| Item | Value | Source |
|---|---|---|
| Hours in the operating window | about 1,370 | from deploy to the end of January 2027 |
| t3.small (x86, 2 vCPU burst, 2 GiB) | 0.0208 USD/h, about 28.50 USD | AWS Pricing API, us-east-2 |
| t4g.small (arm64) | 0.0168 USD/h, about 23 USD | AWS Pricing API, us-east-2 |
| Public IPv4 (Elastic IP) | 0.005 USD/h, about 7 USD | AWS public IPv4 pricing |
| 20 GB gp3 | about 1.60 USD/month, about 3 USD | EBS pricing |
| S3 source bundles | < 0.01 USD (a few MB, deleted after 7 days; same-Region transfer to EC2 is free) | S3 pricing |
| CloudFront, CloudWatch Logs, SNS email, 2 alarms, 1 budget | about 0 (within always-free monthly allowances) | service pricing pages |
| **Total** | **about 33-38 USD (about 19-20 USD per month)** | vs 100 USD Free plan credits |

Optional: completing the Free plan's console activities (for example launching an EC2 instance and creating a budget, which this deployment already does) can add up to 100 USD of credits, a buffer against measurement surprises in Phase 2.

### No surprise charges
- **Billing ceiling:** an account on the AWS Free plan is not billed beyond its credits. The real risk is the credits running out, which closes the account and takes the URL down. The budget alerts and the credit check in `smoke.ts` cover that risk.
- **Paid resources left out:** the design creates none of the resources that typically cause unexpected cost: no NAT gateway, load balancer, KMS key, EBS snapshot, custom metric, Route 53 hosted zone, WAF web ACL or container registry.
- **Bounded variable costs:** CloudWatch Logs ingestion is small because the app logs only errors and startup lines. CloudFront transfer stays far below the 1 TB monthly free allowance.
- **Idle charges:** an Elastic IP is charged even while its instance is stopped. The instance is therefore never left stopped: it runs or the stack is deleted. Teardown releases the IP and Property 3 checks that nothing tagged remains.

- **Memory budget (2 GiB):** OS, Docker and the SSM agent use about 350 MB. The container is capped at 1.5 GB. Phase 1 uses about 100 MB; Phase 2 is to be measured.
- **CPU:** a t3.small earns 24 CPU credits per hour, which is a 20% baseline per vCPU. In `standard` mode a sustained overload slows the instance to baseline instead of adding charges. An idle demo accumulates credits.
- **Disk:** about 5 GB for two image versions and build cache, plus OS, on 20 GB. Logs go to CloudWatch, journald is capped and images are pruned weekly, so nothing grows without bound.

## Availability: failure modes and responses

| Failure | Detection | Response | Expected recovery |
|---|---|---|---|
| App process crashes | systemd | restart after 5 s | < 10 s |
| App alive but not answering | watchdog (3 x 60 s) | restart service | < 4 min |
| Container out of memory | kernel OOM inside the cgroup | systemd restart; the host is unaffected | < 10 s |
| Guest OS hang | `StatusCheckFailed_Instance` | EC2 reboot + email | < 10 min |
| Host hardware failure | `StatusCheckFailed_System` | EC2 recover (same ID, IP, volume) + email | < 15 min |
| Bad deploy | deploy health poll | automatic rollback to `previous` | < 2 min |
| Abusive traffic | rate limit, CPU `standard` mode | 429s; slowdown instead of charges | immediate |
| Disk filling | bounded logs, pruning | none needed | n/a |
| Cost drift | budget alerts | email at 50% / 80% / forecast 100% | n/a |
| Availability Zone outage or stack loss | manual (email, smoke test) | re-run `deploy.ts` (template + bundle are reproducible) | about 15 min |

Accepted limits: this is one instance in one Availability Zone with no load balancer, so a redeploy has a gap of a few seconds and an AZ outage needs a manual redeploy. The in-memory store is intentionally lost on restart, and the seed records return.

## Correctness Properties
Properties marked (PBT) are fast-check property-based tests next to the code. The others are scripted checks run by `smoke.ts`, `teardown.ts` or the deploy script, with a recorded result.

### Property 1: Template is valid (FR-1, NFR-4)
`cfn-lint deploy/aws/template.yaml` reports zero errors, and the deploy script refuses to continue otherwise.

### Property 2: Deploy is idempotent (FR-1.4)
Running `deploy.ts` twice with the same commit and parameters produces "No changes to deploy" for the stack and leaves the same image ID running.

### Property 3: Teardown is complete (FR-6)
After `teardown.ts`, the Resource Groups Tagging API returns no resource tagged `Project=seance` in the Region. Tested at least once on a scratch stack before the public deploy.

### Property 4: Public URL serves the app over HTTPS (FR-2, FR-7)
`GET https://<PublicUrl>/` returns 200 with the app title. `http://` redirects to `https://`. A record created through `POST /records/create` is returned by `POST /records/search`.

### Property 5: Reset is disabled in public (FR-7.3, NFR-1)
`POST https://<PublicUrl>/__reset` returns 404.

### Property 6: The origin is not reachable directly (FR-2.3, NFR-1)
An HTTP request to the Elastic IP on port 80 from outside CloudFront does not connect within 5 s.

### Property 7: Self-healing (FR-4)
After `docker kill seance` through SSM, the public URL answers 200 again within 60 s. After an instance reboot, it answers 200 again within 5 minutes without operator action.

### Property 8 (PBT): Record cap keeps the store bounded and the newest record findable (FR-8.1)
For any cap `c` in 1..20 and any sequence of up to 100 unique valid creates: the number of created records never exceeds `c`; all seed records are always present; the last created record is always found by `findByDocumentNumber`; and the records kept are exactly the last `min(n, c)` created. The model is a plain array sliced to its last `c` items, which is simpler than the store.

### Property 9 (PBT): Rate limit is per IP and bounded (FR-8.2)
For any limit `l` in 1..10 and any interleaving of requests from up to 5 IPs within one window: each IP gets exactly `min(count, l)` allowed responses and the rest are 429; after the window passes, each IP is allowed again. Runs against the limiter module with an injected clock, so no sleeps are needed.

### Property 10: Budget measures gross cost (FR-5.2)
`aws budgets describe-budget` for the stack's budget shows `CostTypes.IncludeCredit = false`. Otherwise credits would hide spend and the alerts would never fire.

## Design Decisions
- **D-1, EC2 instead of ECS Express Mode:** Express Mode creates a Fargate task and an Application Load Balancer. For a 1 vCPU / 2 GB task plus the load balancer and public IPs, that is about 110-130 USD for the operating window, which is above the 100 USD credits. A Free plan account closes when its credits run out, which would take the URL down. One instance costs about a third and still runs the same image. App Runner is closed to new customers. Lightsail is cheaper but fits CloudFormation poorly.
- **D-2, HTTPS through CloudFront's default certificate:** this gives a public HTTPS hostname with no domain, no certificate to manage and no load balancer. CloudFront also absorbs viewer TLS and gives an edge in South America.
- **D-3, CloudFormation:** it needs no installs beyond the AWS CLI already used for sign-in. `cfn-lint` runs through `uvx` without a global install.
- **D-4, source bundle in S3 and build on the instance, instead of a container registry:**
  - Why: the operator machine needs no Docker, there is no registry to secure or pay for, and deploying does not depend on publishing the repository first. The bundle is `git archive` of a commit, so untracked or ignored files can never reach AWS.
  - Cost: builds take minutes on 2 GB. A failed build never replaces the running image.
  - Revisit if: build time becomes a problem, in which case CodeBuild pushing to Amazon ECR is the next step.
- **D-5, Elastic IP:** CloudFront needs a stable origin DNS name. Recovery keeps the Elastic IP, and the name is derived from it (`ec2-a-b-c-d.<region>.compute.amazonaws.com`).
- **D-6, evict instead of reject when the record cap is reached:** rejecting would eventually break the public create flow until a restart. Evicting the oldest created record keeps every flow working and memory bounded. Seed records are never evicted, so the demo always has data.
- **D-7, CPU credits `standard`:** a burstable instance in `unlimited` mode charges for sustained CPU above baseline. `standard` turns overload into slowness, which keeps cost predictable.
- **D-8, IMDS hop limit 1:** containers cannot reach the instance metadata service, so page content or a compromised dependency inside the container cannot obtain the instance role's credentials.
- **D-9, no load balancer, WAF, autoscaling or custom domain:** each adds cost or moving parts without improving a single-instance demo. The in-memory legacy app cannot scale horizontally anyway, because each copy would hold different records.
- **D-10, Node.js 24 and the Playwright base image:** Node.js 20 is past end of life. Phase 2 needs Chromium, and the official Playwright image (`mcr.microsoft.com/playwright:<version>-noble`, tag equal to the installed `playwright` version) provides it with Node.js 24. `.nvmrc` and `engines` move to 24 with it.
- **D-11, operator scripts in TypeScript run by Node.js type stripping:** this keeps the repository's single language without adding a build step or a dependency. The scripts use only erasable TypeScript syntax and are type-checked with `tsc --noEmit -p deploy/aws`.

## Open Questions
- **OQ-1, x86 or arm64:** `t4g.small` saves about 5 USD. The Playwright noble image publishes amd64 and arm64 variants, and building on the instance avoids shipping a cross-architecture image. The default stays `t3.small` until the image and a browser run are verified on arm64.
- **OQ-2, base image version:** Phase 1 uses `node:24-slim`. Phase 2 moves to the Playwright image whose tag equals the `playwright` version in the lockfile.

## To verify on the first real deploy (scratch stack)
- The Free plan account accepts every resource type in the template: CloudFront distribution, AWS Budgets, SNS email subscription, Elastic IP and EC2 recover action.
- The alert email subscription is confirmed by the recipient. Until then, SNS delivers nothing.
- `uvx cfn-lint` runs on the operator machine.
- On the instance: the `dnf-automatic` package and timer exist on Amazon Linux 2023, `docker build` works without the buildx plugin, and `install.sh` run twice reports no changes.

## Security Considerations
- No SSH and no key pair: shell access goes through SSM Session Manager, which is logged by CloudTrail.
- The instance role can read only `bundles/*` in its own bucket and write only to its own log group.
- The bucket blocks all public access. Bundles contain only tracked files and expire after 7 days.
- The origin accepts traffic from CloudFront ranges only. A request sent through someone else's CloudFront distribution reaches the instance but gets 403 from the app, because it lacks the origin secret header.
- CloudFront to origin is plain HTTP inside AWS's network over the public internet. This is accepted because all data is fictional and there are no credentials in transit. Phase 2's fallback (TLS on the instance) would also close this gap.
- `SEANCE_ENABLE_RESET` is never set on the instance. Property 5 checks it on every smoke run.
- The alert email and the account ID exist only as deploy-time parameters and AWS-side state, never in tracked files.
- The origin secret is stored as a plain `String` SSM parameter and as a CloudFront header value, so anyone in the account with `ssm:GetParameter` or `cloudfront:GetDistribution` can read it. AWS's reference pattern keeps it in Secrets Manager with rotation. For a single-account demo with fictional data, the plain parameter is an accepted trade-off: no extra service and no rotation code. The secret only proves that a request came through this distribution, and it protects no data.

## Traceability

| Requirement | Design section | Property |
|---|---|---|
| FR-1 Provisioning | Resources, Parameters | 1, 2 |
| FR-2 Public HTTPS URL | Architecture, Distribution | 4, 6 |
| FR-3 Image delivery and deploy | Host configuration, Operator scripts | 2 |
| FR-4 Self-healing | Host configuration, Availability | 7 |
| FR-5 Cost guardrails | Resources, Capacity and cost | 10 |
| FR-6 Teardown | Operator scripts | 3 |
| FR-7 Verification | Operator scripts | 4, 5, 6 |
| FR-8 Public hardening | Public hardening | 8, 9 |
| FR-9 Phase 2 runtime limits | Phase 2 runtime limits | measured, end-to-end test |
| NFR-1..NFR-5 | Security Considerations, D-3, D-10, D-11 | 1, 5, 6 |
