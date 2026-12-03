/**
 * Shared helpers for the AWS operator scripts: AWS CLI calls, stack lookups and errors.
 * Authentication is the AWS CLI's own session (`aws login`), selected with AWS_PROFILE.
 * No credentials are read, stored or printed here.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const DEFAULT_REGION = 'us-east-2';
export const PROJECT_TAGS = ['Project=seance', 'Environment=demo'];

export type ErrorCode =
  | 'AWS_CLI_FAILED'
  | 'COMMAND_FAILED'
  | 'INVALID_ARGUMENT'
  | 'STACK_NOT_FOUND'
  | 'TIMEOUT'
  | 'CHECK_FAILED';

export class OperatorError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'OperatorError';
    this.code = code;
  }
}

export interface RunResult {
  status: number;
  stdout: string;
  stderr: string;
}

/** Runs a command without a shell (arguments are never interpolated into a command line). */
export function run(command: string, args: string[]): RunResult {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.error) {
    throw new OperatorError('COMMAND_FAILED', `${command} could not start: ${result.error.message}`);
  }
  return { status: result.status ?? 1, stdout: result.stdout, stderr: result.stderr };
}

/** Runs `aws <args>` and returns stdout; throws with the CLI's error message on failure. */
export function aws(region: string, args: string[]): string {
  const result = run('aws', [...args, '--region', region, '--no-cli-pager']);
  if (result.status !== 0) {
    throw new OperatorError('AWS_CLI_FAILED', `aws ${args.slice(0, 2).join(' ')} failed: ${result.stderr.trim()}`);
  }
  return result.stdout;
}

/** Runs `aws <args> --output json` and parses the result. */
export function awsJson<T>(region: string, args: string[]): T {
  const out = aws(region, [...args, '--output', 'json']).trim();
  return (out === '' ? null : JSON.parse(out)) as T;
}

/** Passes a JSON value to the AWS CLI through a private temporary file (file://). */
export function withJsonFile<T>(value: unknown, use: (fileUrl: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), 'seance-'));
  const file = join(dir, 'input.json');
  try {
    writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
    return use(`file://${file}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

interface StackDescription {
  Stacks: Array<{
    StackStatus: string;
    Outputs?: Array<{ OutputKey: string; OutputValue: string }>;
  }>;
}

export interface StackInfo {
  status: string;
  outputs: Record<string, string>;
}

/** Returns the stack's status and outputs, or null if the stack does not exist. */
export function describeStack(region: string, stackName: string): StackInfo | null {
  const result = run('aws', [
    'cloudformation', 'describe-stacks', '--stack-name', stackName,
    '--region', region, '--output', 'json', '--no-cli-pager',
  ]);
  if (result.status !== 0) {
    if (result.stderr.includes('does not exist')) return null;
    throw new OperatorError('AWS_CLI_FAILED', `describe-stacks failed: ${result.stderr.trim()}`);
  }
  const stack = (JSON.parse(result.stdout) as StackDescription).Stacks[0];
  const outputs: Record<string, string> = {};
  for (const o of stack.Outputs ?? []) outputs[o.OutputKey] = o.OutputValue;
  return { status: stack.StackStatus, outputs };
}

export function requireOutput(info: StackInfo, key: string): string {
  const value = info.outputs[key];
  if (!value) throw new OperatorError('STACK_NOT_FOUND', `stack output ${key} is missing`);
  return value;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function log(message: string): void {
  console.log(message);
}

/** Runs a script's main function and maps errors to a non-zero exit with a stable code. */
export function main(fn: () => Promise<void>): void {
  fn().catch((error: unknown) => {
    if (error instanceof OperatorError) {
      console.error(`ERROR ${error.code}: ${error.message}`);
    } else {
      console.error(error);
    }
    process.exit(1);
  });
}
