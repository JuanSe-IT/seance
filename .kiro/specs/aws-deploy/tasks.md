# Tasks: aws-deploy (public deployment on AWS)

The tasks follow two stages. The **minimal path** (tasks 1-7) reaches a public HTTPS URL for the legacy app as early as possible. Tasks 1-4 are local work and create nothing on AWS. The record cap (task 6) lands before the public stack (task 7). The **hardening** stage (tasks 8-12) adds the remaining protections and checks, and Phase 2 runs when the MCP runtime and dashboard are in the image. Creating any AWS resource (tasks 5, 7, 9, 11, 12) happens only after an explicit approval for that specific action, recorded before the action. Each task ends with its checks run and their real results recorded.

## Minimal path

- [x] 1. Align the Node.js version to 24
  - `.nvmrc` and root `engines` to Node.js 24 LTS; `@types/node` to 24
  - Full test suite, typecheck and build pass on Node.js 24
  - The container image's move to `node:24-slim` (OQ-2) is a change to the `Dockerfile` and must land before task 5
  - _Requirements: NFR-4 (D-10)_

- [x] 2. CloudFormation template
  - `deploy/aws/template.yaml` with the resources, parameters, tags, `DeletionPolicy` and outputs in design.md (bucket, role, log group, security group with prefix list, instance with `standard` credits and IMDSv2 hop limit 1, Elastic IP, SNS topic, recover and reboot alarms, CloudFront distribution, budget with `IncludeCredit: false`)
  - `cfn-lint` reports zero errors (Property 1)
  - _Requirements: FR-1, FR-2, FR-4.3, FR-5, NFR-1_

- [x] 3. Host configuration
  - `deploy/aws/host/install.sh` (idempotent): swap, Docker daemon with `awslogs` and `live-restore`, journald cap, `dnf-automatic` security updates, `seance.service`, weekly prune
  - `deploy/aws/host/deploy.sh`: verify SHA-256, build candidate, swap tags, restart, health poll, automatic rollback
  - The watchdog timer is optional in this stage (systemd restart covers crashes)
  - _Requirements: FR-3.2, FR-3.3, FR-4.1, FR-4.4, FR-4.5_

- [x] 4. Operator scripts
  - `deploy/aws/scripts/deploy.ts`, `smoke.ts`, `teardown.ts` (Node.js 24 type stripping, AWS CLI with `AWS_PROFILE`, no dependencies); `deploy/aws/tsconfig.json`; `tsc --noEmit -p deploy/aws` passes
  - `deploy.ts` refuses a failing `cfn-lint`, deploys only committed files of one commit, and prints and tags the deployed commit hash
  - `smoke.ts` reports remaining Free plan credits
  - _Requirements: FR-1.2, FR-3.4, FR-5.6, FR-6.1, FR-6.2, FR-7, NFR-4_

- [ ] 5. Scratch stack: deploy, smoke, tear down
  - Deploy `seance-scratch`; check the items under "To verify on the first real deploy"; run `smoke.ts` (Properties 4, 5, 6) and the budget check (Property 10)
  - `teardown.ts` and the tag check (Property 3)
  - _Requirements: FR-5.2, FR-6.3, FR-7_

- [x] 6. Record cap in the legacy store
  - Add `maxRecords` to `InMemoryStore` (constructor option; `SEANCE_MAX_RECORDS`, default 1000) with eviction of the oldest created record; seed records are never evicted
  - Keep insertion order explicit (do not rely on incidental `Map` behavior after status updates)
  - Example tests: cap reached, seed survives, evicted record no longer found
  - Property 8 (fast-check) in `test/hardening.pbt.test.ts`
  - Done before the public stack, so the public URL never runs with an unbounded store
  - In the same change: the store returns copies; repeated form or query fields are coerced at the HTTP boundary (a repeated field behaves like a missing one, never a 500; property test through HTTP); `trust proxy` = 1 when `SEANCE_TRUST_PROXY=1` (test with a forged `X-Forwarded-For`); 403 without the origin secret when `SEANCE_ORIGIN_SECRET` is set; `nosniff`, `no-referrer`, no `X-Powered-By`
  - _Requirements: FR-8.1, FR-4.5_

- [ ] 7. Public stack
  - Deploy `seance-demo` with the alert email confirmed, from a commit that includes the record cap; `smoke.ts` passes
  - _Requirements: FR-2, FR-7, FR-8.1_

## Hardening (after the public URL is live)

- [x] 8. Per-IP rate limit and request limits
  - New module `apps/legacy/src/http/rate-limit.ts`: fixed-window limiter with injected clock, separate POST/GET limits, bounded IP table (10,000, oldest dropped), 429 page with `Retry-After`
  - `trust proxy` only when `SEANCE_TRUST_PROXY=1`; body limit 16 KB; `requestTimeout` 30 s, `headersTimeout` 15 s
  - Example tests through the HTTP routes (429 after the limit, other IP unaffected)
  - Property 9 (fast-check) against the limiter module, in `test/rate-limit.pbt.test.ts`; enabled by `SEANCE_RATE_LIMIT=1`; `/healthz` exempt; fail-closed origin secret with `SEANCE_REQUIRE_ORIGIN_SECRET=1`
  - _Requirements: FR-8.2, FR-8.3, FR-8.4, FR-8.5, FR-4.5_

- [ ] 9. Self-healing and idempotence checks
  - Watchdog timer in `install.sh` if not added in task 3
  - Re-run deploy with the same commit and confirm no changes (Property 2)
  - Kill the container, then reboot the instance (Property 7)
  - _Requirements: FR-1.4, FR-4_

- [ ] 10. Documentation
  - README section: prerequisites (AWS CLI, `aws login`, Node.js 24, `uv`), deploy, verify, operate (logs, redeploy, rollback, Session Manager), tear down, expected cost, accepted limits; the public URL
  - _Requirements: NFR-5, FR-5.1_

- [ ] 11. Operating check
  - After 24 h: alarms in OK state, budget alert not triggered, log group receiving events, disk and memory within limits (through Session Manager), remaining credits as expected
  - _Requirements: FR-4.5, FR-5, NFR-3_

- [ ] 12. Phase 2 (when the MCP runtime and dashboard are in the image)
  - Runtime limits FR-9.1-FR-9.3 with tests in the runtime package; JSON responses for tool calls
  - Base image to the Playwright image matching the lockfile; shared memory in `seance.service`; measure peak memory with 2 concurrent calls (FR-9.4); decide x86 vs arm64 (OQ-1)
  - End-to-end MCP test through the public URL (FR-9.5); if it fails through CloudFront, apply the documented fallback
  - _Requirements: FR-9_
