# Tasks: aws-deploy (public deployment on AWS)

Order: tasks 1-4 harden the app and the container, 5-8 build the infrastructure and tooling, 9-11 prove it on a scratch stack, then on the public stack. Phase 2 (task 12) runs when the MCP runtime and dashboard are in the image. Each task ends with its checks run and their real results recorded.

- [ ] 1. Record cap in the legacy store
  - Add `maxRecords` to `InMemoryStore` (constructor option; `SEANCE_MAX_RECORDS`, default 1000) with eviction of the oldest created record; seed records are never evicted
  - Keep insertion order explicit (do not rely on incidental `Map` behavior after status updates)
  - Example tests: cap reached, seed survives, evicted record no longer found
  - Property 8 (fast-check) in `store.pbt.test.ts`
  - _Requirements: FR-8.1, FR-4.5_

- [ ] 2. Per-IP rate limit and request limits
  - New module `apps/legacy/src/http/rate-limit.ts`: fixed-window limiter with injected clock, separate POST/GET limits, bounded IP table (10,000, oldest dropped), 429 page with `Retry-After`
  - `trust proxy` only when `SEANCE_TRUST_PROXY=1`; body limit 16 KB; `requestTimeout` 30 s, `headersTimeout` 15 s
  - Example tests through the HTTP routes (429 after the limit, other IP unaffected)
  - Property 9 (fast-check) against the limiter module
  - _Requirements: FR-8.2, FR-8.3, FR-8.4, FR-8.5, FR-4.5_

- [ ] 3. Align the Node.js version to 24
  - `.nvmrc` and root `engines` to Node.js 24 LTS; `@types/node` to 24
  - Full test suite, typecheck and build pass on Node.js 24
  - _Requirements: NFR-4 (D-10)_

- [ ] 4. Container image on Node.js 24
  - `Dockerfile` base moves to Node.js 24 (Phase 1). It moves to `mcr.microsoft.com/playwright:<version>-noble` when Phase 2 adds Playwright, with the tag equal to the installed version and running as the non-root user
  - Local container smoke test passes (`deploy/smoke-test.sh`)
  - _Requirements: FR-3.1, NFR-2 (D-10, OQ-2)_

- [ ] 5. CloudFormation template
  - `deploy/aws/template.yaml` with the resources, parameters, tags and outputs in design.md (bucket, role, log group, security group with prefix list, instance with `standard` credits and IMDSv2 hop limit 1, Elastic IP, SNS topic, recover and reboot alarms, CloudFront distribution, budget with `IncludeCredit: false`)
  - `cfn-lint` reports zero errors (Property 1)
  - _Requirements: FR-1, FR-2, FR-4.3, FR-5, NFR-1_

- [ ] 6. Host configuration
  - `deploy/aws/host/install.sh` (idempotent): swap, Docker daemon with `awslogs` and `live-restore`, journald cap, `dnf-automatic` security updates, `seance.service`, watchdog timer, weekly prune
  - `deploy/aws/host/deploy.sh`: verify SHA-256, build candidate, swap tags, restart, health poll, automatic rollback
  - `shellcheck`-clean (run through a container or `uvx` if available; otherwise record that it was not run)
  - _Requirements: FR-3.2, FR-3.3, FR-4.1, FR-4.2, FR-4.4, FR-4.5_

- [ ] 7. Operator scripts
  - `deploy/aws/scripts/deploy.ts`, `smoke.ts`, `teardown.ts` (Node.js 24 type stripping, AWS CLI with `AWS_PROFILE`, no dependencies); `deploy/aws/tsconfig.json`; `tsc --noEmit -p deploy/aws` passes
  - `deploy.ts` refuses a dirty working tree and a failing `cfn-lint`
  - npm scripts at the root: `deploy:aws`, `smoke:aws`, `teardown:aws`
  - _Requirements: FR-1.2, FR-3.4, FR-6.1, FR-6.2, FR-7, NFR-4_

- [ ] 8. Documentation
  - README section: prerequisites (AWS CLI, `aws login`, Node.js 24, `uv`), deploy, verify, operate (logs, redeploy, rollback, Session Manager), tear down, expected cost, accepted limits
  - _Requirements: NFR-5, FR-5.1_

- [ ] 9. Scratch stack: deploy, verify, tear down
  - Deploy a scratch stack (`seance-scratch`) and run `smoke.ts` (Properties 4, 5, 6)
  - Re-run deploy and confirm no changes (Property 2)
  - Self-healing checks (Property 7): kill the container, then reboot the instance
  - Budget check (Property 10)
  - `teardown.ts` and the tag check (Property 3)
  - _Requirements: FR-1.4, FR-4, FR-5.2, FR-6.3, FR-7_

- [ ] 10. Public stack
  - Deploy `seance-demo` with the alert email confirmed; `smoke.ts` passes; record the public URL in the README
  - _Requirements: FR-2, FR-7_

- [ ] 11. Operating check
  - After 24 h: alarms in OK state, budget alert not triggered, log group receiving events, disk and memory within limits (through Session Manager)
  - _Requirements: FR-4.5, FR-5, NFR-3_

- [ ] 12. Phase 2 (when the MCP runtime and dashboard are in the image)
  - Runtime limits FR-9.1-FR-9.3 with tests in the runtime package
  - `--shm-size=512m` in `seance.service`; measure peak memory with 2 concurrent calls (FR-9.4); decide x86 vs arm64 (OQ-1)
  - End-to-end MCP test through the public URL (FR-9.5); if streaming fails through CloudFront, apply the documented fallback
  - _Requirements: FR-9_
