#!/usr/bin/env node
// ScopeLace from the command line (scripts and CI on this computer).
//
//   SCOPELACE_KEY=slk_… node scripts/scopelace.mjs <command> [options]
//
//   import <file>…              import HAR, Burp XML or tool result files
//   query "<query>" [--json]    search stored traffic with the query language
//   retest [--json] [--fail-on-open]
//                               each confirmed finding against its captured proof;
//                               --fail-on-open exits 1 while any is still open
//   results <file>…             JUnit XML or Newman JSON results as test-case results
//   gate [--suite tag] [--json] [--fail]
//                               the release gate against the current results;
//                               --fail exits 1 when it is not met (no-go)
//   report [--out file.md]      the report as Markdown
//   whoami                      which program the key belongs to
//
// The key comes from Settings → Command line (one per program). ScopeLace
// still listens on this computer only and never sends requests to targets:
// retest compares requests you resent from your proxy.
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';

const args = process.argv.slice(2);
const cmd = args[0];
const flag = (f) => args.includes(f);
const opt = (f) => {
  const i = args.indexOf(f);
  return i >= 0 ? args[i + 1] : undefined;
};
const base = (process.env.SCOPELACE_URL ?? `http://127.0.0.1:${process.env.SCOPELACE_PORT ?? '8765'}`).replace(/\/+$/, '');
const key = process.env.SCOPELACE_KEY ?? '';

function usage(code = 2) {
  console.error(readFileSync(new URL(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
  process.exit(code);
}

async function api(path, init = {}) {
  const u = new URL(base);
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)) {
    console.error(`SCOPELACE_URL must be this computer (127.0.0.1, localhost, ::1), got ${u.hostname}`);
    process.exit(2);
  }
  const res = await fetch(`${base}/api/automation${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, 'X-ScopeLace-Client': '1', ...(init.headers ?? {}) },
  }).catch((e) => {
    console.error(`ScopeLace is not reachable at ${base} (${e.cause?.code ?? e.message}). Start it with: pnpm start`);
    process.exit(3);
  });
  const text = await res.text();
  const body = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    const m = Array.isArray(body?.message) ? body.message.join('; ') : (body?.message ?? res.statusText);
    console.error(`Error ${res.status}: ${m}${typeof body?.at === 'number' ? ` (at character ${body.at})` : ''}`);
    process.exit(res.status === 401 ? 4 : 1);
  }
  return body;
}

const MARK = { fixed: '✓ fixed', open: '✗ open', changed: '? changed', 'not-retested': '· not retested', 'no-proof': '· no proof' };

if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') usage(cmd ? 0 : 2);
if (!/^slk_/.test(key)) {
  console.error('Set SCOPELACE_KEY to a command-line key (Settings → Command line in the program).');
  process.exit(2);
}

if (cmd === 'whoami') {
  const r = await api('/whoami');
  console.log(`${r.programId} (key: ${r.key})`);
} else if (cmd === 'import') {
  const files = args.slice(1).filter((a) => !a.startsWith('--'));
  if (!files.length) usage();
  for (const f of files) {
    const r = await api('/import', { method: 'POST', body: readFileSync(f), headers: { 'Content-Type': 'application/octet-stream', 'X-ScopeLace-File-Name': basename(f) } });
    console.log(`${f}: ${r.kept} kept, ${r.duplicates} duplicates, ${r.refused?.total ?? 0} out of scope${r.leads ? `, ${r.leads.added ?? 0} leads` : ''}`);
  }
} else if (cmd === 'query') {
  const q = args[1];
  if (q === undefined) usage();
  const r = await api(`/search?query=${encodeURIComponent(q)}&take=${Number(opt('--take') ?? 100)}`);
  if (flag('--json')) console.log(JSON.stringify(r, null, 2));
  else {
    for (const x of r.rows) console.log(`${x.status}\t${x.method}\t${x.url}`);
    console.error(`${r.rows.length} match${r.rows.length === 1 ? '' : 'es'} in ${r.scanned} of ${r.total} requests`);
  }
} else if (cmd === 'retest') {
  const r = await api('/retest');
  if (flag('--json')) console.log(JSON.stringify(r, null, 2));
  else {
    for (const f of r.findings) console.log(`${(MARK[f.verdict] ?? f.verdict).padEnd(16)} ${f.title}  (${f.endpoint})\n${''.padEnd(17)}${f.reason}`);
    console.log(`\n${r.counts.fixed} fixed, ${r.counts.open} open, ${r.counts.changed} changed, ${r.counts['not-retested']} not retested, ${r.counts['no-proof']} without proof`);
  }
  if (flag('--fail-on-open') && r.counts.open > 0) process.exit(1);
} else if (cmd === 'results') {
  const files = args.slice(1).filter((a) => !a.startsWith('--'));
  if (!files.length) usage();
  for (const f of files) {
    const r = await api('/results', { method: 'POST', body: readFileSync(f), headers: { 'Content-Type': 'application/octet-stream' } });
    console.log(`${f}: ${r.passed} passed, ${r.failed} failed, ${r.skipped} skipped · ${r.updated} cases updated, ${r.created} new${r.linked ? `, ${r.linked} linked to endpoints` : ''}`);
  }
} else if (cmd === 'gate') {
  const suite = opt('--suite');
  const r = await api(`/gate${suite ? `?suite=${encodeURIComponent(suite)}` : ''}`);
  if (flag('--json')) console.log(JSON.stringify(r, null, 2));
  else {
    for (const c of r.result.checks) console.log(`${c.ok ? '✓' : '✗'} ${c.label}: ${c.detail}`);
    console.log(`\nRelease gate ${r.result.verdict === 'go' ? 'met (go)' : 'not met (no-go)'} · ${r.cases} test case${r.cases === 1 ? '' : 's'}${suite ? ` tagged ${suite}` : ''}. The release decision is still signed in Test runs.`);
  }
  if (flag('--fail') && r.result.verdict !== 'go') process.exit(1);
} else if (cmd === 'report') {
  const r = await api('/report');
  const out = opt('--out');
  if (out) {
    writeFileSync(out, r.markdown);
    console.error(`Report written to ${out}`);
  } else process.stdout.write(r.markdown);
} else usage();
