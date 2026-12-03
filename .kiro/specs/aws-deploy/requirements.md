# Requirements: aws-deploy (public deployment on AWS)

## Overview
Séance is reachable at a public HTTPS URL on AWS, free for visitors, for a continuous operating window through the end of January 2027. A small, reviewable CloudFormation definition creates the environment with one command and removes it with another. The deployment must keep running without operator action and at a predictable cost within the AWS Free plan credits.

The same container image serves the legacy app (Phase 1) and later the dashboard and the MCP endpoint (Phase 2). The image stays portable: no AWS-specific code in the application.

## Functional Requirements

### FR-1: Provisioning
**Priority:** MUST
- FR-1.1: One CloudFormation template under `deploy/aws/` defines every AWS resource of the deployment.
- FR-1.2: The deploy command creates or updates the stack and deploys a given commit of the repository.
- FR-1.3: The instance type, alert email and monthly budget are parameters, not edits to the template.
- FR-1.4: Applying the same template, commit and parameters twice changes nothing.
- FR-1.5: The default Region is us-east-2; nothing in the template depends on a specific account.

### FR-2: Public HTTPS URL
**Priority:** MUST
- FR-2.1: The app is served over HTTPS on a hostname provided by AWS, without owning a domain.
- FR-2.2: Plain HTTP requests are redirected to HTTPS.
- FR-2.3: The compute instance accepts application traffic only from the HTTPS front door, not directly from the internet.
- FR-2.4: All HTTP methods and request bodies needed by HTML forms and by MCP Streamable HTTP pass through; no response is cached.
- FR-2.5: The front door adds a secret origin header to every request; the app answers 403 to any request without it. The secret is generated at deploy time and never committed or printed.
- FR-2.6: The container runs with all Linux capabilities dropped, `no-new-privileges`, a read-only root filesystem and a size-limited `/tmp`.

### FR-3: Image delivery and deploy
**Priority:** MUST
- FR-3.1: The image is built from the repository's `Dockerfile` from a bundle that contains only tracked files of one commit.
- FR-3.2: The bundle's integrity is verified (SHA-256) before it is used.
- FR-3.3: A deploy whose new image fails its health check rolls back automatically to the previous image.
- FR-3.4: Deploying requires no Docker on the operator's machine and no long-lived access keys.

### FR-4: Self-healing
**Priority:** MUST
- FR-4.1: The app process is restarted automatically if it exits.
- FR-4.2: The app is restarted automatically if it stops answering HTTP for 3 consecutive minutes.
- FR-4.3: The instance is rebooted automatically if its operating system stops responding, and recovered automatically if its host fails.
- FR-4.4: After a reboot or recovery, the app starts again without operator action.
- FR-4.5: No resource can grow without bound: memory (container cap and swap), disk (log retention, image pruning), stored records (FR-8.1) and tracked client IPs (FR-8.2).

### FR-5: Cost guardrails
**Priority:** MUST
- FR-5.1: The expected total cost of the operating window is documented and stays below the available credits.
- FR-5.2: A budget measures gross cost (credits excluded) and emails at 50%, 80% and 100% of actual spend and at 100% of forecast spend.
- FR-5.3: Burstable instances run with `standard` CPU credits (no surplus charges).
- FR-5.4: Every resource is tagged `Project=seance` and `Environment=demo`.
- FR-5.5: The deployment creates no NAT gateway, load balancer, KMS key, snapshot, custom metric, hosted zone, WAF web ACL or container registry.
- FR-5.6: The smoke command reports the remaining Free plan credits and warns below 40 USD.
- FR-5.7: The instance is never left stopped with its Elastic IP allocated; teardown releases everything.

### FR-6: Teardown
**Priority:** MUST
- FR-6.1: One command removes every resource of the deployment, including the contents of the source bucket.
- FR-6.2: After teardown, no resource tagged `Project=seance` remains in the Region, and the command reports it.
- FR-6.3: Teardown is tested at least once on a scratch stack before the public deployment.

### FR-7: Verification
**Priority:** MUST
- FR-7.1: A smoke command checks the public URL and reports pass/fail per check.
- FR-7.2: It checks the home page over HTTPS and the create-then-search flow.
- FR-7.3: It checks that `POST /__reset` returns 404 on the public URL.
- FR-7.4: It checks that the instance is not reachable directly on port 80.

### FR-8: Public hardening of the legacy app
**Priority:** MUST
- FR-8.1: The number of created records is capped (`SEANCE_MAX_RECORDS`, default 1000). When the cap is reached, the oldest created record is evicted. Seed records are never evicted, and the newest record is always findable.
- FR-8.2: Requests are rate limited per client IP (defaults: 30 POST and 300 GET per minute). Over the limit, the app answers 429 with `Retry-After`. The limiter tracks at most 10,000 IPs.
- FR-8.3: The client IP is taken from the front door's forwarding header only when `SEANCE_TRUST_PROXY=1`, trusting exactly one proxy hop, so a forged forwarding header cannot change it.
- FR-8.4: Request bodies are limited to 16 KB (413 above it); request and header timeouts are 30 s and 15 s.
- FR-8.8: `GET /healthz` answers 200 `ok` with no data. It is exempt from the origin secret check and the rate limit, so local health checks never need the secret.
- FR-8.9: With `SEANCE_REQUIRE_ORIGIN_SECRET=1` (set on the public deployment), the app refuses to start unless `SEANCE_ORIGIN_SECRET` has at least 32 characters, so a missing secret can never leave the app open.
- FR-8.5: With the new variables unset, behavior and existing tests are unchanged, except that the record cap applies with its default. The rate limit is enabled with `SEANCE_RATE_LIMIT=1` (set on the public deployment), because every test request comes from one address.
- FR-8.6: A form or query field sent several times is treated as missing: the request gets the same response as without that field, never a 500.
- FR-8.7: The store returns copies of records, so no caller can change stored or seed records through a returned object.

### FR-9: Phase 2 runtime limits
**Priority:** MUST (verified when the MCP runtime and dashboard are added to the image)
- FR-9.1: At most 2 concurrent browser executions, a queue of at most 10, and a typed `BUSY` error beyond it.
- FR-9.2: Each tool call times out after 25 s, below the front door's 60 s origin timeout, and the MCP endpoint answers tool calls with plain JSON responses rather than event streams.
- FR-9.3: Each tool call uses a fresh browser context, which is closed when the call ends, including on error.
- FR-9.4: Peak memory with 2 concurrent calls, with Chromium's shared memory set (1 GB to start), is measured on the instance and stays below 1.3 GB; otherwise the instance type changes through its parameter.
- FR-9.5: An MCP client completes `initialize`, `tools/list` and one `tools/call` through the public HTTPS URL.

## Non-Functional Requirements

### NFR-1: Security
- No secrets, account IDs, ARNs containing account IDs, or personal data in tracked files; the alert email is a deploy-time parameter.
- `SEANCE_ENABLE_RESET` is never set on the public deployment.
- Least privilege: the instance role reads only its own bundle prefix and writes only its own log group.
- No SSH and no key pair; shell access through SSM Session Manager.
- IMDSv2 is required, with hop limit 1.
- The source bucket blocks all public access and is encrypted.

### NFR-2: Portability
The application contains no AWS-specific code. The same image runs on any container host. AWS-specific pieces live only under `deploy/aws/`.

### NFR-3: Observability
Container logs go to CloudWatch Logs with 14-day retention. Alarms and budget alerts reach the alert email. Logs contain no tool inputs.

### NFR-4: Reproducibility
- The template passes `cfn-lint` with zero errors.
- Deploy, smoke and teardown are documented commands that run on Windows, macOS and Linux with Node.js 24 and the AWS CLI.

### NFR-5: Documentation
A README section explains, in product terms: prerequisites, deploy, verify, operate (logs, redeploy, rollback) and tear down.

## Out of Scope
Custom domain, autoscaling, multiple instances or Regions, load balancers, databases, CI/CD pipelines, WAF, and anything that needs a paid plan beyond the available credits.

## Open Questions (tracked in design.md)
- OQ-1: x86 (`t3.small`) or arm64 (`t4g.small`).
- OQ-2: exact Playwright base image version.
