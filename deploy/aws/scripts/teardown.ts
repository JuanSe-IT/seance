/**
 * Removes every resource of one Seance stack and verifies that nothing tagged remains.
 *
 * Usage:
 *   node deploy/aws/scripts/teardown.ts --stack seance-scratch --yes [--region us-east-2]
 *
 * --yes is required: deletion cannot be undone (the in-memory demo data is lost anyway).
 */
import { parseArgs } from 'node:util';
import { DEFAULT_REGION, OperatorError, aws, awsJson, describeStack, log, main, sleep } from './aws.ts';

interface TaggedResources {
  ResourceTagMappingList: Array<{ ResourceARN: string }>;
}

/** Resources still tagged with this stack's name (CloudFront is listed in us-east-1). */
function leftovers(region: string, stackName: string): string[] {
  const filters = ['--tag-filters', 'Key=Project,Values=seance', `Key=aws:cloudformation:stack-name,Values=${stackName}`];
  const regions = region === 'us-east-1' ? [region] : [region, 'us-east-1'];
  return regions.flatMap((r) =>
    awsJson<TaggedResources>(r, ['resourcegroupstaggingapi', 'get-resources', ...filters])
      .ResourceTagMappingList.map((m) => m.ResourceARN));
}

main(async () => {
  const { values } = parseArgs({
    options: { stack: { type: 'string' }, yes: { type: 'boolean', default: false }, region: { type: 'string', default: DEFAULT_REGION } },
  });
  const region = values.region ?? DEFAULT_REGION;
  const stackName = values.stack;
  if (!stackName) throw new OperatorError('INVALID_ARGUMENT', '--stack is required');
  if (!values.yes) throw new OperatorError('INVALID_ARGUMENT', `pass --yes to delete stack ${stackName} and all its resources`);

  const stack = describeStack(region, stackName);
  if (stack) {
    const bucket = stack.outputs.SourceBucketName;
    if (bucket) {
      log(`== empty bucket ${bucket}`);
      aws(region, ['s3', 'rm', `s3://${bucket}`, '--recursive', '--only-show-errors']);
    }
    log(`== delete stack ${stackName} (CloudFront removal can take several minutes)`);
    aws(region, ['cloudformation', 'delete-stack', '--stack-name', stackName]);
    aws(region, ['cloudformation', 'wait', 'stack-delete-complete', '--stack-name', stackName]);
  } else {
    log(`== stack ${stackName} does not exist; checking for leftovers only`);
  }

  // The tagging index is eventually consistent: retry before reporting leftovers.
  let remaining: string[] = [];
  for (let attempt = 0; attempt < 4; attempt++) {
    remaining = leftovers(region, stackName);
    if (remaining.length === 0) break;
    await sleep(20_000);
  }
  if (remaining.length > 0) {
    throw new OperatorError('CHECK_FAILED', `resources still tagged for ${stackName}:\n${remaining.join('\n')}`);
  }
  log(`PASS nothing tagged for ${stackName} remains`);
});
