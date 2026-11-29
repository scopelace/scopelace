// Records ordinary GraphLab use as HAR files, one per user, with a real
// browser (Playwright): two authors doing their normal work through the web
// page's GraphQL client, no attacks. Also saves the schema the way a
// developer tool would fetch it, for ScopeLace's GraphQL reader.
// Usage: node labs/graphlab/record.mjs [baseUrl] [outDir]
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';
/* global gql -- defined by the GraphLab page inside page.evaluate */
import { pathToFileURL } from 'node:url';

const INTROSPECTION = 'query IntrospectionQuery { __schema { queryType { name } mutationType { name } subscriptionType { name } types { kind name fields { name args { name } isDeprecated } } } }';

async function session(browser, base, harPath, who, steps) {
  const context = await browser.newContext({ recordHar: { path: harPath, content: 'embed' } });
  const page = await context.newPage();
  await page.goto(base + '/');
  await page.fill('input[name=email]', `${who}@graphlab.test`);
  await page.fill('input[name=password]', `FAKE-${who}-pass`);
  await page.click('button');
  await page.waitForFunction(() => document.getElementById('out').textContent.includes('token'));
  // `gql` is defined by the GraphLab page itself.
  for (const [query, variables] of steps) await page.evaluate(([q, v]) => gql(q, v), [query, variables ?? {}]);
  await context.close();
}

export const GRAPHLAB_USERS = {
  alice: [
    ['query Me { me { id name email role } }'],
    ['query MyInvoices { myInvoices { id amount currency status } }'],
    ['query Invoice($id: ID!) { invoice(id: $id) { id amount status billingAddress } }', { id: 'inv_5001' }],
    ['query Post($id: ID!) { post(id: $id) { id title body status author { id name } } }', { id: 7001 }],
    ['mutation CreatePost($title: String!, $body: String) { createPost(title: $title, body: $body) { id status } }', { title: 'Weekly notes', body: 'Draft.' }],
    ['mutation UpdatePost($id: ID!, $status: PostStatus) { updatePost(id: $id, status: $status) { id status } }', { id: 7002, status: 'PUBLISHED' }],
    ['query Search($term: String!) { search(term: $term) { id title } }', { term: 'notes' }],
    [INTROSPECTION],
  ],
  bob: [
    ['query Me { me { id name email role } }'],
    ['query MyInvoices { myInvoices { id amount currency status } }'],
    ['query Invoice($id: ID!) { invoice(id: $id) { id amount status billingAddress } }', { id: 'inv_5002' }],
    ['query Post($id: ID!) { post(id: $id) { id title body status author { id name } } }', { id: 7003 }],
    ['query User($id: ID!) { user(id: $id) { id name posts { id title } } }', { id: 'u-402' }],
  ],
};

export async function recordGraphLab(browser, base, outDir) {
  mkdirSync(outDir, { recursive: true });
  const files = {};
  for (const [who, steps] of Object.entries(GRAPHLAB_USERS)) {
    files[who] = join(outDir, `graphlab-${who}.har`);
    await session(browser, base, files[who], who, steps);
  }
  const schema = await (await fetch(base + '/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: INTROSPECTION }) })).json();
  files.schema = join(outDir, 'graphlab-schema.json');
  writeFileSync(files.schema, JSON.stringify(schema, null, 2));
  await fetch(base + '/api/__lab/reset', { method: 'POST' });
  return files;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const base = process.argv[2] ?? 'http://127.0.0.1:4300';
  const out = resolve(process.argv[3] ?? 'captures');
  const browser = await chromium.launch();
  const files = await recordGraphLab(browser, base, out);
  await browser.close();
  console.log(`Recorded:\n  ${Object.values(files).join('\n  ')}`);
}
