// Quality gate: typecheck and fast (non-property) tests for every workspace
// package with uncommitted changes. Prints a short report to stdout so the
// agent sees the result. Every command is a fixed string; no external input is
// interpolated into a shell command. Advisory only: it always exits 0.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ROOTS = ['apps', 'packages'];
const MAX_LINES = 40;
const MAX_BUFFER = 8 * 1024 * 1024;
const TOTAL_BUDGET_MS = 240_000;
const startedAt = Date.now();

function remainingMs() {
  return TOTAL_BUDGET_MS - (Date.now() - startedAt);
}

function run(command, cwd, timeout = remainingMs()) {
  const result = spawnSync(command, {
    cwd,
    shell: true,
    encoding: 'utf8',
    timeout: Math.max(timeout, 1_000),
    maxBuffer: MAX_BUFFER
  });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
  const timedOut = result.error?.code === 'ETIMEDOUT' || result.signal === 'SIGTERM';
  return { ok: result.status === 0, timedOut, output };
}

function workspaces(problems) {
  const found = [];
  for (const root of ROOTS) {
    if (!existsSync(root)) continue;
    for (const dir of readdirSync(root, { withFileTypes: true })) {
      const pkgPath = join(root, dir.name, 'package.json');
      if (!dir.isDirectory() || !existsSync(pkgPath)) continue;
      try {
        const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
        found.push({ dir: `${root}/${dir.name}`, name: pkg.name ?? dir.name, scripts: pkg.scripts ?? {} });
      } catch {
        problems.push(`Unreadable package.json, skipped: ${pkgPath}`);
      }
    }
  }
  return found;
}

function changedPaths() {
  const status = run('git status --porcelain --untracked-files=all', '.', 30_000);
  if (!status.ok) return null;
  return status.output
    .split('\n')
    .map((line) => line.slice(3).trim().replace(/^"|"$/g, ''))
    .filter(Boolean);
}

function tail(text) {
  return text.split('\n').slice(-MAX_LINES).join('\n');
}

const paths = changedPaths();
if (paths === null) {
  console.log('Quality gate: skipped (git status unavailable).');
  process.exit(0);
}

const problems = [];
const targets = workspaces(problems).filter((ws) => paths.some((p) => p.startsWith(`${ws.dir}/`)));
if (targets.length === 0 && problems.length === 0) {
  console.log('Quality gate: no workspace package has uncommitted changes; nothing to check.');
  process.exit(0);
}

const report = [...problems];
let failed = problems.length > 0;
let budgetExhausted = false;
for (const ws of targets) {
  const checks = [];
  if (ws.scripts.typecheck) checks.push(['typecheck', 'npm run typecheck --silent']);
  if (ws.scripts.test) checks.push(['fast tests', 'npx --no-install vitest run --globals --exclude "**/*.pbt.test.ts"']);
  for (const [label, command] of checks) {
    if (budgetExhausted || remainingMs() <= 0) {
      budgetExhausted = true;
      failed = true;
      report.push(`SKIPPED ${ws.name} ${label}: time budget of ${TOTAL_BUDGET_MS / 1000}s used up`);
      continue;
    }
    const result = run(command, ws.dir);
    if (result.ok) {
      report.push(`PASS ${ws.name} ${label}`);
    } else if (result.timedOut) {
      budgetExhausted = true;
      failed = true;
      report.push(`TIMED OUT ${ws.name} ${label} (time budget of ${TOTAL_BUDGET_MS / 1000}s)`);
    } else {
      failed = true;
      report.push(`FAIL ${ws.name} ${label}\n${tail(result.output)}`);
    }
  }
}

console.log(`Quality gate: ${failed ? 'FAILED' : 'passed'}`);
console.log(report.join('\n'));
console.log('Property tests were not run (fast suite only); run the package test:pbt script for those.');
if (failed) {
  console.log('Fix the problems above before marking the task complete.');
}
