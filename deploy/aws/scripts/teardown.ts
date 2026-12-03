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
 *   2. Direct lookups per service (instance, distribution, bucket, Elastic IP) say "gone".
 *   3. The resource tagging index lists nothing. It is eventually consistent and can lag for
 *      minutes, so after 1 and 2 passed a non-empty index is a warning, not a failure.
 */
import { parseArgs } from 'node:util';
import {
  DEFAULT_REGION, OperatorError, aws, awsJson, describeStack, log, main, run, sleep,
  type RunResult,
} from './aws.ts';

const REQUIRED_PROJECT_TAG = 'seance';
const CLOUDFRONT_REGION = 'us-east-1';
const GONE_ATTEMPTS = 6;
const GONE_WAIT_MS = 10_000;
const TAG_INDEX_WAIT_MS = 20_000;
const TAG_INDEX_ATTEMPTS_AFTER_VERIFIED = 6;
const TAG_INDEX_ATTEMPTS_ALONE = 15;

type TargetKind = 'instance' | 'distribution' | 'bucket' | 'Elastic IP';

interface Target {
  kind: TargetKind;
  id: string;
}

interface StackResources {
  StackResourceSummaries: Array<{ ResourceType: string; PhysicalResourceId?: string }>;
}

interface TaggedResources {
  ResourceTagMappingList: Array<{ ResourceARN: string }>;
}

const RESOURCE_KINDS: Record<string, TargetKind> = {
  'AWS::EC2::Instance': 'instance',
  'AWS::CloudFront::Distribution': 'distribution',
  'AWS::S3::Bucket': 'bucket',
  'AWS::EC2::EIP': 'Elastic IP',
};

/** The resources worth confirming one by one: the ones that cost money or are public. */
function collectTargets(region: string, stackName: string): Target[] {
  const listed = awsJson<StackResources>(region, ['cloudformation', 'list-stack-resources', '--stack-name', stackName]);
  const targets: Target[] = [];
  for (const summary of listed.StackResourceSummaries) {
    const kind = RESOURCE_KINDS[summary.ResourceType];
    const id = summary.PhysicalResourceId;
    if (!kind || !id) continue;
    if (!/^[A-Za-z0-9._:/-]+$/.test(id)) throw new OperatorError('CHECK_FAILED', `unexpected ${kind} id: ${id}`);
    targets.push({ kind, id });
  }
  return targets;
}

/** Calls the AWS CLI without throwing, so the caller can read "not found" errors. */
function probe(region: string, args: string[]): RunResult {
  return run('aws', [...args, '--region', region, '--output', 'json', '--no-cli-pager']);
}

function answer(target: Target, result: RunResult, notFound: string[], exists: () => boolean): boolean {
  if (result.status === 0) return exists();
  if (notFound.some((marker) => result.stderr.includes(marker))) return false;
  throw new OperatorError('AWS_CLI_FAILED', `lookup of ${target.kind} ${target.id} failed: ${result.stderr.trim()}`);
}

/** True while the resource can still be found. */
function stillExists(region: string, target: Target): boolean {
  switch (target.kind) {
    case 'instance': {
      const result = probe(region, ['ec2', 'describe-instances', '--instance-ids', target.id]);
      return answer(target, result, ['InvalidInstanceID.NotFound'], () =>
        (JSON.parse(result.stdout) as { Reservations: Array<{ Instances: Array<{ State: { Name: string } }> }> })
          .Reservations.some((r) => r.Instances.some((i) => i.State.Name !== 'terminated')));
    }
    case 'distribution': {
      const result = probe(CLOUDFRONT_REGION, ['cloudfront', 'get-distribution', '--id', target.id]);
      return answer(target, result, ['NoSuchDistribution'], () => true);
    }
    case 'bucket': {
      const result = probe(region, ['s3api', 'head-bucket', '--bucket', target.id]);
      return answer(target, result, ['404', 'Not Found', 'NoSuchBucket'], () => true);
    }
    case 'Elastic IP': {
      const result = probe(region, ['ec2', 'describe-addresses', '--public-ips', target.id]);
      return answer(target, result, ['InvalidAddress.NotFound'], () =>
        (JSON.parse(result.stdout) as { Addresses: unknown[] }).Addresses.length > 0);
    }
  }
}

async function confirmGone(region: string, targets: Target[]): Promise<void> {
  let pending = targets;
  for (let attempt = 1; attempt <= GONE_ATTEMPTS && pending.length > 0; attempt++) {
    pending = pending.filter((t) => stillExists(region, t));
    if (pending.length > 0 && attempt < GONE_ATTEMPTS) await sleep(GONE_WAIT_MS);
  }
  if (pending.length > 0) {
    throw new OperatorError('CHECK_FAILED', `still found after deletion:\n${pending.map((t) => `${t.kind} ${t.id}`).join('\n')}`);
  }
  for (const t of targets) log(`   gone: ${t.kind} ${t.id}`);
}

/** Resources still tagged with this stack's name (CloudFront is listed in us-east-1). */
function leftovers(region: string, stackName: string): string[] {
  const filters = ['--tag-filters', `Key=Project,Values=${REQUIRED_PROJECT_TAG}`, `Key=aws:cloudformation:stack-name,Values=${stackName}`];
  const regions = region === 'us-east-1' ? [region] : [region, 'us-east-1'];
  return regions.flatMap((r) =>
    awsJson<TaggedResources>(r, ['resourcegroupstaggingapi', 'get-resources', ...filters])
      .ResourceTagMappingList.map((m) => m.ResourceARN));
}

async function waitForTagIndex(region: string, stackName: string, attempts: number): Promise<string[]> {
  let remaining: string[] = [];
  for (let attempt = 1; attempt <= attempts; attempt++) {
    remaining = leftovers(region, stackName);
    if (remaining.length === 0) break;
    if (attempt < attempts) await sleep(TAG_INDEX_WAIT_MS);
  }
  return remaining;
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
        `Read its events in the CloudFormation console, fix the blocker and run teardown again.` +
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
    const targets = collectTargets(region, stackName);
    for (const target of targets) {
      if (target.kind === 'bucket') emptyBucket(region, target.id);
    }
    deleteStackAndWait(region, stackName, stack.id);
    log('== confirm each resource is gone');
    await confirmGone(region, targets);
    verified = true;
  } else {
    log(`== stack ${stackName} does not exist; checking for leftovers only`);
  }

  log('== resource tagging index (can lag for minutes)');
  const remaining = await waitForTagIndex(region, stackName, verified ? TAG_INDEX_ATTEMPTS_AFTER_VERIFIED : TAG_INDEX_ATTEMPTS_ALONE);
  if (remaining.length > 0 && !verified) {
    throw new OperatorError(
      'CHECK_FAILED',
      `resources still tagged for ${stackName} (the index can lag; run teardown again in a few minutes to re-check):\n${remaining.join('\n')}`,
    );
  }
  if (remaining.length > 0) {
    log(`WARN the tagging index still lists ${remaining.length} resource(s) although CloudFormation and the direct lookups say they are gone. It is usually lag; re-run this command in a few minutes to re-check:\n${remaining.join('\n')}`);
  }
  log(verified
    ? `PASS ${stackName} is deleted (DELETE_COMPLETE) and its instance, distribution, bucket and Elastic IP were confirmed gone`
    : `PASS nothing tagged for ${stackName} remains`);
});
