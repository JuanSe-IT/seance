---
inclusion: always
---

# Engineering rules

Apply to every change in this repository. Project context: `product.md`, `tech.md`, `structure.md`, `security.md`.

## 1. Language
All code, comments, identifiers, commit messages, docs, README, UI strings and specs are written in English.

## 2. Scope
Build only what `product.md` defines. Do not add features, packages, services or abstractions that the active spec does not require; propose them instead. Prefer deleting code over adding code, and polish what exists before adding anything new.

## 3. Specs
- Non-trivial features are specified in `.kiro/specs/<name>/` (requirements, design, tasks). Tiny fixes (typos, one-line bugs, config) may be done directly.
- Specs, code, comments and docs are standalone: they describe the product and its engineering, written for a reader who has just opened the repository.
- Correctness properties in `design.md` become property-based tests (fast-check), traced to requirement numbers.

## 4. Testing
- Run the relevant tests before marking a task complete and report the real result. Do not claim something works unless it was run.
- Never weaken, skip or delete a test or property to make it pass. A failing property is a finding: fix the code, or explain why the property is wrong.
- If blocked after two genuine attempts, stop and summarize the blocker instead of looping.

## 5. Commits
Conventional Commits (`feat:`, `fix:`, `test:`, `docs:`, `chore:`), one logical change each. Never commit secrets. `.kiro/` is part of the repository and is never ignored.

## 6. Safety
- Work only inside this workspace. Never read, print or commit secrets; use `.env.example` with placeholders.
- Fictional data only; no real personal data, brand names, logos or copyrighted material.
- Ask before destructive or global actions: `rm -rf`, force push, `git reset --hard`, deleting branches, global installs, `sudo`.

## 7. Dependencies
Keep them few and pinned, commit the lockfile, use MIT-compatible licenses, and justify each addition. Run `npm audit` after adding dependencies.

## 8. Completion report
After each task, a five-line summary in chat: what changed, tests run and result, requirement numbers covered, commit hash, next step.
