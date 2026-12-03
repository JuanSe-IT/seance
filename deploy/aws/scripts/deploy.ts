/**
 * Creates or updates the Seance stack and deploys one commit of the repository to it.
 *
 * Usage:
 *   node deploy/aws/scripts/deploy.ts --stack seance-scratch --email <address> [--commit <ref>]
 *     [--instance-type t3.small] [--budget 25] [--region us-east-2]
 *
 * --email is required when the stack is created; on updates the previous value is kept.
 * The bundle is `git archive` of one commit, so only committed, tracked files reach AWS.
 */
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  DEFAULT_REGION, OperatorError, PROJECT_TAGS, aws, awsJson, describeStack, log, main,
  mustBeDeletedFirst, requireOutput, run, sleep, withJsonFile,
} from './aws.ts';

const TEMPLATE = 'deploy/aws/template.yaml';
const CFN_LINT_VERSION = '1.61.0';
const INSTANCE_TYPES = ['t3.small', 't4g.small', 'c7i-flex.large'];
const SSM_TIMEOUT_S = 1800;

function parseOptions() {
  const { values } = parseArgs({
    options: {
      stack: { type: 'string' },
      email: { type: 'string' },
      commit: { type: 'string', default: 'HEAD' },
      'instance-type': { type: 'string' },
      budget: { type: 'string' },
      region: { type: 'string', default: DEFAULT_REGION },
    },
  });
  if (!values.stack || !/^[a-zA-Z][a-zA-Z0-9-]{0,63}$/.test(values.stack)) {
    throw new OperatorError('INVALID_ARGUMENT', '--stack is required (letters, digits, hyphens)');
  }
  const instanceType = values['instance-type'];
  if (instanceType && !INSTANCE_TYPES.includes(instanceType)) {
    throw new OperatorError('INVALID_ARGUMENT', `--instance-type must be one of ${INSTANCE_TYPES.join(', ')}`);
  }
  if (values.budget && !/^\d{1,3}$/.test(values.budget)) {
    throw new OperatorError('INVALID_ARGUMENT', '--budget must be a whole number of USD');
  }
  return { ...values, stack: values.stack, instanceType, region: values.region ?? DEFAULT_REGION };
}

function resolveCommit(ref: string): string {
  const result = run('git', ['rev-parse', '--verify', `${ref}^{commit}`]);
  if (result.status !== 0) throw new OperatorError('INVALID_ARGUMENT', `unknown commit: ${ref}`);
  return result.stdout.trim();
}

function lintTemplate(region: string): void {
  log(`== cfn-lint ${CFN_LINT_VERSION}`);
  const result = run('uvx', ['--from', `cfn-lint==${CFN_LINT_VERSION}`, 'cfn-lint', '--regions', region, '--', TEMPLATE]);
  if (result.status !== 0) {
    throw new OperatorError('CHECK_FAILED', `cfn-lint reported problems:\n${result.stdout}${result.stderr}`);
  }
}

function lookupNetwork(region: string): { vpcId: string; prefixListId: string } {
  const vpcs = awsJson<{ Vpcs: Array<{ VpcId: string }> }>(region, [
    'ec2', 'describe-vpcs', '--filters', 'Name=is-default,Values=true',
  ]);
  const lists = awsJson<{ PrefixLists: Array<{ PrefixListId: string }> }>(region, [
    'ec2', 'describe-managed-prefix-lists',
    '--filters', 'Name=prefix-list-name,Values=com.amazonaws.global.cloudfront.origin-facing',
  ]);
  const vpcId = vpcs.Vpcs[0]?.VpcId;
  const prefixListId = lists.PrefixLists[0]?.PrefixListId;
  if (!vpcId) throw new OperatorError('CHECK_FAILED', 'no default VPC in this Region');
  if (!prefixListId) throw new OperatorError('CHECK_FAILED', 'CloudFront origin-facing prefix list not found');
  return { vpcId, prefixListId };
}

function deployStack(opts: ReturnType<typeof parseOptions>, commit: string): void {
  const existing = describeStack(opts.region, opts.stack);
  if (existing && mustBeDeletedFirst(existing.status)) {
    throw new OperatorError(
      'CHECK_FAILED',
      `stack ${opts.stack} is in state ${existing.status} and cannot be updated. ` +
        `Run teardown first: node deploy/aws/scripts/teardown.ts --stack ${opts.stack} --yes --region ${opts.region}`,
    );
  }
  const network = lookupNetwork(opts.region);
  const params = [`VpcId=${network.vpcId}`, `CloudFrontPrefixListId=${network.prefixListId}`];
  if (opts.instanceType) params.push(`InstanceType=${opts.instanceType}`);
  if (opts.budget) params.push(`MonthlyBudgetUsd=${opts.budget}`);
  if (opts.email) params.push(`AlertEmail=${opts.email}`);
  if (!existing) {
    if (!opts.email) throw new OperatorError('INVALID_ARGUMENT', '--email is required to create the stack');
    // Generated once; on updates CloudFormation keeps the previous (NoEcho) value.
    params.push(`OriginSecret=${randomBytes(32).toString('hex')}`);
  }
  log(`== ${existing ? 'update' : 'create'} stack ${opts.stack} (parameters: ${params.filter((p) => !p.startsWith('OriginSecret=') && !p.startsWith('AlertEmail=')).join(' ')})`);
  aws(opts.region, [
    'cloudformation', 'deploy', '--stack-name', opts.stack, '--template-file', TEMPLATE,
    '--capabilities', 'CAPABILITY_IAM', '--no-fail-on-empty-changeset',
    '--parameter-overrides', ...params,
    '--tags', ...PROJECT_TAGS, `Commit=${commit}`,
  ]);
}

function buildBundle(commit: string): { file: string; sha256: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'seance-bundle-'));
  const file = join(dir, `${commit}.tar.gz`);
  const result = run('git', ['archive', '--format=tar.gz', '-o', file, commit]);
  if (result.status !== 0) throw new OperatorError('COMMAND_FAILED', `git archive failed: ${result.stderr}`);
  const sha256 = createHash('sha256').update(readFileSync(file)).digest('hex');
  return { file, sha256, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

async function waitForManagedInstance(region: string, instanceId: string): Promise<void> {
  log('== wait for the instance to register with SSM');
  for (let i = 0; i < 60; i++) {
    const info = awsJson<{ InstanceInformationList: Array<{ PingStatus: string }> }>(region, [
      'ssm', 'describe-instance-information', '--filters', `Key=InstanceIds,Values=${instanceId}`,
    ]);
    if (info.InstanceInformationList[0]?.PingStatus === 'Online') return;
    await sleep(10_000);
  }
  throw new OperatorError('TIMEOUT', 'instance did not come online in SSM within 10 minutes');
}

function deployCommands(o: {
  bucket: string; key: string; sha256: string; commit: string; logGroup: string; region: string; secretParam: string;
}): string[] {
  // Values are AWS identifiers, hex digests and stack outputs; each is validated before use.
  for (const [name, value] of Object.entries(o)) {
    if (!/^[A-Za-z0-9/._-]+$/.test(value)) throw new OperatorError('CHECK_FAILED', `unsafe value for ${name}`);
  }
  const dir = `/opt/seance/releases/${o.commit}`;
  return [
    'set -euo pipefail',
    'cloud-init status --wait > /dev/null || true',
    'tmp=$(mktemp -d); trap \'rm -rf "$tmp"\' EXIT',
    `aws s3 cp "s3://${o.bucket}/${o.key}" "$tmp/bundle.tar.gz" --region ${o.region} --only-show-errors`,
    `echo "${o.sha256}  $tmp/bundle.tar.gz" | sha256sum -c -`,
    `rm -rf "${dir}" && mkdir -p "${dir}"`,
    `tar -xzf "$tmp/bundle.tar.gz" -C "${dir}"`,
    `bash "${dir}/deploy/aws/host/deploy.sh" "${dir}" "${o.logGroup}" "${o.region}" "${o.secretParam}"`,
  ];
}

async function runOnInstance(region: string, instanceId: string, commands: string[]): Promise<void> {
  const commandId = withJsonFile({ commands, executionTimeout: [String(SSM_TIMEOUT_S)] }, (params) =>
    awsJson<{ Command: { CommandId: string } }>(region, [
      'ssm', 'send-command', '--instance-ids', instanceId, '--document-name', 'AWS-RunShellScript',
      '--comment', 'seance deploy', '--parameters', params,
    ]).Command.CommandId);
  log(`== deploy command ${commandId} sent; waiting (build can take several minutes)`);
  const terminal = new Set(['Success', 'Failed', 'Cancelled', 'TimedOut']);
  for (let waited = 0; waited < SSM_TIMEOUT_S + 120; waited += 15) {
    await sleep(15_000);
    const r = run('aws', [
      'ssm', 'get-command-invocation', '--command-id', commandId, '--instance-id', instanceId,
      '--region', region, '--output', 'json', '--no-cli-pager',
    ]);
    if (r.status !== 0) continue; // the invocation can take a moment to appear
    const inv = JSON.parse(r.stdout) as { Status: string; StandardOutputContent: string; StandardErrorContent: string };
    if (!terminal.has(inv.Status)) continue;
    log(inv.StandardOutputContent.split('\n').slice(-25).join('\n'));
    if (inv.Status !== 'Success') {
      throw new OperatorError('COMMAND_FAILED', `deploy on the instance ended ${inv.Status}:\n${inv.StandardErrorContent.split('\n').slice(-25).join('\n')}`);
    }
    return;
  }
  throw new OperatorError('TIMEOUT', 'deploy command did not finish in time');
}

main(async () => {
  const opts = parseOptions();
  const commit = resolveCommit(opts.commit);
  if (run('git', ['status', '--porcelain']).stdout.trim() !== '') {
    log('note: the working tree has uncommitted changes; they are NOT deployed (only the commit is).');
  }
  log(`== deploying commit ${commit} to stack ${opts.stack} in ${opts.region}`);
  lintTemplate(opts.region);
  deployStack(opts, commit);

  const stack = describeStack(opts.region, opts.stack);
  if (!stack) throw new OperatorError('STACK_NOT_FOUND', 'stack disappeared after deploy');
  const bucket = requireOutput(stack, 'SourceBucketName');
  const instanceId = requireOutput(stack, 'InstanceId');

  const bundle = buildBundle(commit);
  const key = `bundles/${commit}.tar.gz`;
  try {
    log(`== upload bundle (sha256 ${bundle.sha256})`);
    aws(opts.region, ['s3', 'cp', bundle.file, `s3://${bucket}/${key}`, '--only-show-errors']);
  } finally {
    bundle.cleanup();
  }

  await waitForManagedInstance(opts.region, instanceId);
  await runOnInstance(opts.region, instanceId, deployCommands({
    bucket, key, sha256: bundle.sha256, commit, region: opts.region,
    logGroup: requireOutput(stack, 'AppLogGroupName'),
    secretParam: requireOutput(stack, 'OriginSecretParameterName'),
  }));

  log(`== deployed ${commit}`);
  log(`PublicUrl: ${requireOutput(stack, 'PublicUrl')}`);
});
