/**
 * Checks the public deployment and prints PASS/FAIL per check (exit 1 on any FAIL).
 *
 * Usage:
 *   node deploy/aws/scripts/smoke.ts --stack seance-scratch [--region us-east-2]
 *   node deploy/aws/scripts/smoke.ts --url https://<distribution>.cloudfront.net   (HTTP checks only)
 */
import { randomBytes } from 'node:crypto';
import { Socket } from 'node:net';
import { parseArgs } from 'node:util';
import { DEFAULT_REGION, OperatorError, awsJson, describeStack, log, main, requireOutput } from './aws.ts';

const CREDIT_WARNING_USD = 40;
let failures = 0;

function report(ok: boolean, name: string, detail = ''): void {
  if (!ok) failures++;
  log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` (${detail})` : ''}`);
}

async function check(name: string, fn: () => Promise<string | void>): Promise<void> {
  try {
    const detail = await fn();
    report(true, name, detail ?? '');
  } catch (error) {
    report(false, name, error instanceof Error ? error.message : String(error));
  }
}

function form(fields: Record<string, string>): RequestInit {
  return {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(fields).toString(),
    signal: AbortSignal.timeout(20_000),
  };
}

function expect(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

async function httpChecks(baseUrl: string): Promise<void> {
  await check('dashboard at / over HTTPS', async () => {
    const res = await fetch(`${baseUrl}/`, { signal: AbortSignal.timeout(20_000) });
    const body = await res.text();
    expect(res.status === 200, `status ${res.status}`);
    expect(body.includes('<title>Séance</title>'), 'dashboard title not found');
  });

  await check('legacy app at /records/search over HTTPS', async () => {
    const res = await fetch(`${baseUrl}/records/search`, { signal: AbortSignal.timeout(20_000) });
    const body = await res.text();
    expect(res.status === 200, `status ${res.status}`);
    expect(body.includes('Registro Civil 1999'), 'app title not found');
  });

  await check('MCP tools/list over HTTPS', async () => {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      signal: AbortSignal.timeout(30_000),
    });
    expect(res.status === 200, `status ${res.status}`);
    const answer = (await res.json()) as { result?: { tools?: Array<{ name: string }> } };
    const names = (answer.result?.tools ?? []).map((t) => t.name);
    expect(names.includes('search_records'), `tools: ${names.join(', ') || 'none'}`);
    return `${names.length} tools`;
  });

  await check('HTTP redirects to HTTPS', async () => {
    const res = await fetch(baseUrl.replace(/^https:/, 'http:') + '/', { redirect: 'manual', signal: AbortSignal.timeout(20_000) });
    const location = res.headers.get('location') ?? '';
    expect([301, 302, 307, 308].includes(res.status), `status ${res.status}`);
    expect(location.startsWith('https://'), `location ${location}`);
  });

  const doc = `SMOKE-${randomBytes(4).toString('hex').toUpperCase()}`;
  await check('create then search', async () => {
    const created = await fetch(`${baseUrl}/records/create`, {
      ...form({ documentNumber: doc, fullName: 'Prueba Humo', birthDate: '01/01/1990', birthplace: '01', status: 'ACTIVE' }),
      redirect: 'manual',
    });
    expect(created.status === 302, `create status ${created.status}`);
    const found = await fetch(`${baseUrl}/records/search`, form({ documentNumber: doc }));
    expect((await found.text()).includes(doc), 'created record not found by search');
    return doc;
  });

  await check('reset endpoint disabled', async () => {
    const res = await fetch(`${baseUrl}/__reset`, { method: 'POST', signal: AbortSignal.timeout(20_000) });
    expect(res.status === 404, `status ${res.status}`);
  });
}

function originClosed(ip: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = new Socket();
    socket.setTimeout(5_000);
    socket.once('connect', () => { socket.destroy(); reject(new Error(`port 80 on ${ip} accepted a direct connection`)); });
    socket.once('timeout', () => { socket.destroy(); resolve('timed out as expected'); });
    socket.once('error', (e) => { socket.destroy(); resolve(`refused as expected: ${e.message}`); });
    socket.connect(80, ip);
  });
}

async function accountChecks(region: string, stackName: string): Promise<void> {
  const stack = describeStack(region, stackName);
  if (!stack) throw new OperatorError('STACK_NOT_FOUND', `stack ${stackName} not found`);

  await check('origin not reachable directly', async () => {
    const instanceId = requireOutput(stack, 'InstanceId');
    const r = awsJson<{ Reservations: Array<{ Instances: Array<{ PublicIpAddress?: string }> }> }>(region, [
      'ec2', 'describe-instances', '--instance-ids', instanceId,
    ]);
    const ip = r.Reservations[0]?.Instances[0]?.PublicIpAddress;
    expect(Boolean(ip), 'instance has no public IP');
    return originClosed(ip as string);
  });

  await check('budget measures gross cost', async () => {
    const account = awsJson<{ Account: string }>(region, ['sts', 'get-caller-identity']).Account;
    const b = awsJson<{ Budget: { CostTypes?: { IncludeCredit?: boolean } } }>(region, [
      'budgets', 'describe-budget', '--account-id', account, '--budget-name', `${stackName}-monthly-gross`,
    ]);
    expect(b.Budget.CostTypes?.IncludeCredit === false, 'IncludeCredit is not false');
  });

  await check('remaining Free plan credits', async () => {
    const plan = awsJson<{ accountPlanType: string; accountPlanRemainingCredits?: { amount: number } }>(
      'us-east-1', ['freetier', 'get-account-plan-state']);
    const left = plan.accountPlanRemainingCredits?.amount;
    if (left === undefined) return `plan ${plan.accountPlanType}, no credit balance reported`;
    if (left < CREDIT_WARNING_USD) log(`WARN remaining credits ${left} USD are below ${CREDIT_WARNING_USD} USD`);
    return `${left} USD left`;
  });
}

main(async () => {
  const { values } = parseArgs({
    options: { stack: { type: 'string' }, url: { type: 'string' }, region: { type: 'string', default: DEFAULT_REGION } },
  });
  const region = values.region ?? DEFAULT_REGION;
  let url = values.url;
  if (!url && values.stack) {
    const stack = describeStack(region, values.stack);
    if (!stack) throw new OperatorError('STACK_NOT_FOUND', `stack ${values.stack} not found`);
    url = requireOutput(stack, 'PublicUrl');
  }
  // Plain HTTP is accepted only for a local app (http://localhost:<port>), to test this script itself.
  const localUrl = /^http:\/\/(localhost|127\.0\.0\.1):\d{2,5}$/;
  if (!url || !(/^https:\/\/[a-z0-9.-]+$/.test(url) || localUrl.test(url))) {
    throw new OperatorError('INVALID_ARGUMENT', 'pass --stack <name> or --url https://<host>');
  }
  log(`== smoke test ${url}`);
  await httpChecks(url);
  if (values.stack) await accountChecks(region, values.stack);
  log(failures === 0 ? '== all checks passed' : `== ${failures} check(s) failed`);
  if (failures > 0) process.exit(1);
});
