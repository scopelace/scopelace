// Step 2 demo: run the synthetic ShopLab capture through scope and redaction.
// Usage: pnpm demo:scope
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Har, checkScope, createRedactor, parseProgram } from '../src/index.ts';

const read = (rel: string) => JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8')) as unknown;
const program = parseProgram(read('../../../examples/scopes/shoplab.scope.json'));
const har = Har.parse(read('../../../examples/synthetic-traffic/shoplab-basic.har'));
// A fresh key each run: fingerprints match within a run, not across runs.
const redactor = createRedactor({ fingerprintKey: randomBytes(32) });

console.log(`Program: ${program.name}\n`);
for (const e of har.log.entries) {
  const d = checkScope(program, e.request.url);
  const verdict = d.inScope ? 'IN ' : `OUT (${d.reason})`;
  console.log(`${verdict.padEnd(24)} ${e.request.method.padEnd(5)} ${e.request.url}`);
}

const login = har.log.entries.find((e) => e.request.url.endsWith('/api/login'))!;
const order = har.log.entries.find((e) => e.request.url.endsWith('/api/orders/1001'))!;
const show = (title: string, before: unknown, after: unknown) =>
  console.log(`\n${title}\n  before: ${JSON.stringify(before)}\n  after:  ${JSON.stringify(after)}`);

const rl = redactor.entry(login);
const ro = redactor.entry(order);
show('Login request body', login.request.postData?.text, rl.request.postData?.text);
show('Login Set-Cookie', login.response.headers.find((h) => h.name === 'Set-Cookie')?.value,
  rl.response.headers.find((h) => h.name === 'Set-Cookie')?.value);
show('Order request headers', order.request.headers.filter((h) => h.name !== 'User-Agent'),
  ro.request.headers.filter((h) => h.name !== 'User-Agent'));
