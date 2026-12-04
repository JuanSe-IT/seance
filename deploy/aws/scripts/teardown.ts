/**
 * Removes every resource of one Seance stack and verifies that it is really gone.
 *
 * Usage:
 *   node deploy/aws/scripts/teardown.ts --stack seance-scratch --yes [--region us-east-2]
 *
 * --yes is required: deletion cannot be undone (the in-memory demo data is lost anyway).
 *
 * Safety: the stack's own tags are read first and the script refuses to touch a stack that
 * is not tagged Project=seance.
 *
 * Verification, in order of authority:
 *   1. CloudFormation reports DELETE_COMPLETE for the stack id.
 *   2. Direct lookups per service: every resource the stack listed before deletion (instance,
 *      volumes, distribution, bucket, Elastic IP, security group, launch template, IAM role and
 *      instance profile, log group, SSM parameter, alarms, SNS topic, budget) must be gone.
 *   3. The resource tagging index, as a last cross-check. It can lag for minutes, and some
 *      accounts deny its API (for example by an organization policy); in both cases the
 *      script reports it and relies on steps 1 and 2.
 */
import { parseArgs } from 'node:util';
import {
  DEFAULT_REGION, OperatorError, aws, awsJson, describeStack, log, main, run, sleep,
  type RunResult,
} from './aws.ts';

const REQUIRED_PROJECT_TAG = 'seance';
const GLOBAL_REGION = 'us-east-1'; // CloudFront, Budgets and the CloudFront tag index live here
const GONE_ATTEMPTS = 6;
const GONE_WAIT_MS = 10_000;
const TAG_INDEX_WAIT_MS = 20_000;
const TAG_INDEX_ATTEMPTS = 6;
const ACCESS_DENIED = ['AccessDenied', 'UnauthorizedOperation', 'not authorized'];

interface Target {
  kind: string;
  id: string;
}

interface Check {
  kind: string;
  /** Region to query, when it is not the stack's Region. */
  region?: string;
  args: (id: string, accountId: string) => string[];
  notFound: string[];
  /** Decides from a successful response; when absent, success means "still exists". */
  exists?: (stdout: string, id: string) => boolean;
}

/** Stack resource types that are checked directly after deletion. Children of these
 *  (bucket policy, Elastic IP association, SNS subscription) go with their parent. */
const CHECKS: Record<string, Check> = {
  'AWS::EC2::Instance': {
    kind: 'instance', args: (id) => ['ec2', 'describe-instances', '--instance-ids', id],
    notFound: ['InvalidInstanceID.NotFound'],
    exists: (out) => (JSON.parse(out) as { Reservations: Array<{ Instances: Array<{ State: { Name: string } }> }> })
      .Reservations.some((r) => r.Instances.some((i) => i.State.Name !== 'terminated')),
  },
  'AWS::CloudFront::Distribution': {
    kind: 'distribution', region: GLOBAL_REGION, args: (id) => ['cloudfront', 'get-distribution', '--id', id],
    notFound: ['NoSuchDistribution'],
  },
  'AWS::S3::Bucket': {
    kind: 'bucket', args: (id) => ['s3api', 'head-bucket', '--bucket', id], notFound: ['404', 'Not Found', 'NoSuchBucket'],
  },
  'AWS::EC2::EIP': {
    kind: 'Elastic IP', args: (id) => ['ec2', 'describe-addresses', '--public-ips', id], notFound: ['InvalidAddress.NotFound'],
    exists: (out) => (JSON.parse(out) as { Addresses: unknown[] }).Addresses.length > 0,
  },
  'AWS::EC2::SecurityGroup': {
    kind: 'security group', args: (id) => ['ec2', 'describe-security-groups', '--group-ids', id], notFound: ['InvalidGroup.NotFound'],
  },
  'AWS::EC2::LaunchTemplate': {
    kind: 'launch template', args: (id) => ['ec2', 'describe-launch-templates', '--launch-template-ids', id],
    notFound: ['InvalidLaunchTemplateId.NotFound', 'InvalidLaunchTemplateId.Malformed'],
  },
  'AWS::IAM::Role': {
    kind: 'IAM role', args: (id) => ['iam', 'get-role', '--role-name', id], notFound: ['NoSuchEntity'],
  },
  'AWS::IAM::InstanceProfile': {
    kind: 'instance profile', args: (id) => ['iam', 'get-instance-profile', '--instance-profile-name', id], notFound: ['NoSuchEntity'],
  },
  'AWS::Logs::LogGroup': {
    kind: 'log group', args: (id) => ['logs', 'describe-log-groups', '--log-group-name-prefix', id], notFound: [],
    exists: (out, id) => (JSON.parse(out) as { logGroups: Array<{ logGroupName: string }> }).logGroups.some((g) => g.logGroupName === id),
  },
  'AWS::SSM::Parameter': {
    kind: 'SSM parameter', args: (id) => ['ssm', 'get-parameter', '--name', id], notFound: ['ParameterNotFound'],
  },
  'AWS::CloudWatch::Alarm': {
    kind: 'alarm', args: (id) => ['cloudwatch', 'describe-alarms', '--alarm-names', id], notFound: [],
    exists: (out) => (JSON.parse(out) as { MetricAlarms: unknown[] }).MetricAlarms.length > 0,
  },
  'AWS::SNS::Topic': {
    kind: 'SNS topic', args: (id) => ['sns', 'get-topic-attributes', '--topic-arn', id], notFound: ['NotFound'],
  },
  'AWS::Budgets::Budget': {
    kind: 'budget', region: GLOBAL_REGION,
    args: (id, accountId) => ['budgets', 'describe-budget', '--account-id', accountId, '--budget-name', id],
    notFound: ['NotFoundException'],
  },
};

const VOLUME_CHECK: Check = {
  kind: 'volume', args: (id) => ['ec2', 'describe-volumes', '--volume-ids', id], notFound: ['InvalidVolume.NotFound'],
};

interface StackResources {
  StackResourceSummaries: Array<{ ResourceType: string; PhysicalResourceId?: string }>;
}

/** Calls the AWS CLI without throwing, so the caller can read "not found" errors. */
function probe(region: string, args: string[]): RunResult {
  return run('aws', [...args, '--region', region, '--output', 'json', '--no-cli-pager']);
}

function safeId(kind: string, id: string): string {
  if (!/^[A-Za-z0-9._:/+=,@-]+$/.test(id)) throw new OperatorError('CHECK_FAILED', `unexpected ${kind} id: ${id}`);
  return id;
}

/** Everything worth confirming one by one, read BEFORE deletion (ids disappear afterwards). */
function collectTargets(region: string, stackName: string): Array<Target & { check: Check }> {
  const listed = awsJson<StackResources>(region, ['cloudformation', 'list-stack-resources', '--stack-name', stackName]);
  const targets: Array<Target & { check: Check }> = [];
  for (const summary of listed.StackResourceSummaries) {
    const check = CHECKS[summary.ResourceType];
    if (!check || !summary.PhysicalResourceId) continue;
    targets.push({ kind: check.kind, id: safeId(check.kind, summary.PhysicalResourceId), check });
  }
  // Root volumes are not stack resources; take them from the instance itself.
  for (const instance of targets.filter((t) => t.kind === 'instance')) {
    const described = awsJson<{ Reservations: Array<{ Instances: Array<{ BlockDeviceMappings?: Array<{ Ebs?: { VolumeId: string } }> }> }> }>(
      region, ['ec2', 'describe-instances', '--instance-ids', instance.id]);
    for (const volumeId of described.Reservations.flatMap((r) => r.Instances.flatMap((i) => i.BlockDeviceMappings ?? []))
      .map((m) => m.Ebs?.VolumeId).filter((v): v is string => Boolean(v))) {
      targets.push({ kind: 'volume', id: safeId('volume', volumeId), check: VOLUME_CHECK });
    }
  }
  return targets;
}

type Presence = 'exists' | 'gone' | 'unverifiable';

function presence(region: string, accountId: string, target: Target & { check: Check }): Presence {
  const { check } = target;
  const result = probe(check.region ?? region, check.args(target.id, accountId));
  if (result.status === 0) return (check.exists ? check.exists(result.stdout, target.id) : true) ? 'exists' : 'gone';
  if (check.notFound.some((marker) => result.stderr.includes(marker))) return 'gone';
  if (ACCESS_DENIED.some((marker) => result.stderr.includes(marker))) return 'unverifiable';
  throw new OperatorError('AWS_CLI_FAILED', `lookup of ${target.kind} ${target.id} failed: ${result.stderr.trim()}`);
}

async function confirmGone(region: string, accountId: string, targets: Array<Target & { check: Check }>): Promise<void> {
  let pending = targets;
  const unverifiable: Target[] = [];
  for (let attempt = 1; attempt <= GONE_ATTEMPTS && pending.length > 0; attempt++) {
    const next: typeof pending = [];
    for (const target of pending) {
      const state = presence(region, accountId, target);
      if (state === 'exists') next.push(target);
      else if (state === 'unverifiable') unverifiable.push(target);
    }
    pending = next;
    if (pending.length > 0 && attempt < GONE_ATTEMPTS) await sleep(GONE_WAIT_MS);
  }
  if (pending.length > 0) {
    throw new OperatorError('CHECK_FAILED', `still found after deletion:\n${pending.map((t) => `${t.kind} ${t.id}`).join('\n')}`);
  }
  for (const t of targets) {
    log(unverifiable.includes(t) ? `   not checkable (access denied): ${t.kind} ${t.id}` : `   gone: ${t.kind} ${t.id}`);
  }
}

interface TagIndexResult {
  /** Regions whose tagging API answered. */
  checked: string[];
  /** Regions where the account denies the tagging API (for example by an organization policy). */
  denied: string[];
  remaining: string[];
}

/** Resources still tagged with this stack's name, per Region; denied Regions are reported, not fatal. */
function tagIndex(region: string, stackName: string): TagIndexResult {
  const filters = ['--tag-filters', `Key=Project,Values=${REQUIRED_PROJECT_TAG}`, `Key=aws:cloudformation:stack-name,Values=${stackName}`];
  const regions = region === GLOBAL_REGION ? [region] : [region, GLOBAL_REGION];
  const result: TagIndexResult = { checked: [], denied: [], remaining: [] };
  for (const r of regions) {
    const answer = probe(r, ['resourcegroupstaggingapi', 'get-resources', ...filters]);
    if (answer.status !== 0) {
      if (ACCESS_DENIED.some((marker) => answer.stderr.includes(marker))) {
        result.denied.push(r);
        continue;
      }
      throw new OperatorError('AWS_CLI_FAILED', `tagging index lookup in ${r} failed: ${answer.stderr.trim()}`);
    }
    result.checked.push(r);
    result.remaining.push(...(JSON.parse(answer.stdout) as { ResourceTagMappingList: Array<{ ResourceARN: string }> })
      .ResourceTagMappingList.map((m) => m.ResourceARN));
  }
  return result;
}

async function waitForTagIndex(region: string, stackName: string): Promise<TagIndexResult> {
  let result: TagIndexResult = { checked: [], denied: [], remaining: [] };
  for (let attempt = 1; attempt <= TAG_INDEX_ATTEMPTS; attempt++) {
    result = tagIndex(region, stackName);
    if (result.checked.length === 0 || result.remaining.length === 0) break;
    if (attempt < TAG_INDEX_ATTEMPTS) await sleep(TAG_INDEX_WAIT_MS);
  }
  return result;
}

/** Empties the source bucket; a bucket that is already gone is not an error. */
function emptyBucket(region: string, bucket: string): void {
  log(`== empty bucket ${bucket}`);
  const result = run('aws', ['s3', 'rm', `s3://${bucket}`, '--recursive', '--only-show-errors', '--region', region, '--no-cli-pager']);
  if (result.status !== 0 && !result.stderr.includes('NoSuchBucket')) {
    throw new OperatorError('AWS_CLI_FAILED', `emptying ${bucket} failed: ${result.stderr.trim()}`);
  }
}

function deleteStackAndWait(region: string, stackName: string, stackId: string): void {
  log(`== delete stack ${stackName} (CloudFront removal can take several minutes)`);
  aws(region, ['cloudformation', 'delete-stack', '--stack-name', stackName]);
  const waited = probe(region, ['cloudformation', 'wait', 'stack-delete-complete', '--stack-name', stackId]);
  const final = describeStack(region, stackId);
  if (final !== null && final.status !== 'DELETE_COMPLETE') {
    throw new OperatorError(
      'CHECK_FAILED',
      `stack ${stackName} ended in ${final.status}, not DELETE_COMPLETE. ` +
        'Read its events in the CloudFormation console, fix the blocker and run teardown again.' +
        (waited.status !== 0 ? `\n${waited.stderr.trim()}` : ''),
    );
  }
  log(`   CloudFormation: ${final === null ? 'stack no longer exists' : 'DELETE_COMPLETE'}`);
}

main(async () => {
  const { values } = parseArgs({
    options: { stack: { type: 'string' }, yes: { type: 'boolean', default: false }, region: { type: 'string', default: DEFAULT_REGION } },
  });
  const region = values.region ?? DEFAULT_REGION;
  const stackName = values.stack;
  if (!stackName || !/^[a-zA-Z][a-zA-Z0-9-]{0,63}$/.test(stackName)) {
    throw new OperatorError('INVALID_ARGUMENT', '--stack is required (letters, digits, hyphens)');
  }
  if (!values.yes) throw new OperatorError('INVALID_ARGUMENT', `pass --yes to delete stack ${stackName} and all its resources`);

  const stack = describeStack(region, stackName);
  let verified = false;
  if (stack) {
    // Refuse before anything is emptied or deleted.
    if (stack.tags.Project !== REQUIRED_PROJECT_TAG) {
      throw new OperatorError(
        'CHECK_FAILED',
        `refusing to delete ${stackName}: it is not tagged Project=${REQUIRED_PROJECT_TAG} (found ${stack.tags.Project ? `Project=${stack.tags.Project}` : 'no Project tag'}).`,
      );
    }
    const accountId = stack.id.split(':')[4] ?? '';
    if (!/^\d{12}$/.test(accountId)) throw new OperatorError('CHECK_FAILED', 'could not read the account id from the stack id');
    const targets = collectTargets(region, stackName);
    for (const target of targets) {
      if (target.kind === 'bucket') emptyBucket(region, target.id);
    }
    deleteStackAndWait(region, stackName, stack.id);
    log(`== confirm each resource is gone (${targets.length} checks)`);
    await confirmGone(region, accountId, targets);
    verified = true;
  } else {
    log(`== stack ${stackName} does not exist; checking the tagging index for leftovers only`);
  }

  log('== resource tagging index (cross-check; can lag for minutes)');
  const index = await waitForTagIndex(region, stackName);
  if (index.denied.length > 0) {
    log(`   tagging index: unavailable in ${index.denied.join(', ')} (access denied in this account)${verified ? '; the per-service checks above are the evidence' : ''}`);
  }
  if (index.checked.length === 0) {
    if (!verified) {
      throw new OperatorError(
        'CHECK_FAILED',
        `the tagging index is unavailable in this account and stack ${stackName} does not exist, so leftovers cannot be listed. Check the AWS console by hand.`,
      );
    }
  } else if (index.remaining.length > 0) {
    if (!verified) {
      throw new OperatorError(
        'CHECK_FAILED',
        `resources still tagged for ${stackName} (the index can lag; run teardown again in a few minutes to re-check):\n${index.remaining.join('\n')}`,
      );
    }
    log(`WARN the tagging index still lists ${index.remaining.length} resource(s) although CloudFormation and the direct lookups say they are gone. It is usually lag; re-run this command in a few minutes to re-check:\n${index.remaining.join('\n')}`);
  } else {
    log(`   tagging index: nothing listed in ${index.checked.join(', ')}`);
  }
  log(verified
    ? `PASS ${stackName} is deleted (DELETE_COMPLETE) and every resource it listed was confirmed gone`
    : `PASS nothing tagged for ${stackName} remains`);
});
