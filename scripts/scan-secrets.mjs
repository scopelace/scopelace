#!/usr/bin/env node
// Blocks commits that contain likely secrets. Run: pnpm secrets:scan [--staged]
// Matches containing FAKE or EXAMPLE are allowed: that is how synthetic
// fixtures mark their credentials. For CI, gitleaks is added in a later step.
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';

const PATTERNS = [
  ['AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['private key block', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})\b/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/],
  ['Anthropic API key', /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ['OpenAI-style API key', /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Stripe live key', /\b[rs]k_live_[0-9a-zA-Z]{20,}\b/],
  ['ScopeLace ingest key', /\b(?:sli|fpi)_[A-Za-z0-9_-]{32,}/],
  ['JSON Web Token', /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/],
  ['credential assignment', /\b(?:api[_-]?key|secret|token|passw(?:or)?d)\b["']?\s*[:=]\s*["']?[A-Za-z0-9/+_-]{16,}/i],
];
const ALLOWED = /FAKE|EXAMPLE/i;
const SKIP = /(^|\/)(pnpm-lock\.yaml|LICENSE)$|\.(png|jpe?g|gif|ico|pdf|woff2?|zip|gz|webm|mp4)$/;
const MAX_BYTES = 5 * 1024 * 1024;

const staged = process.argv.includes('--staged');
const git = (args) => execFileSync('git', args, { encoding: 'utf8' }).split('\n').filter(Boolean);
const paths = staged
  ? git(['diff', '--cached', '--name-only', '--diff-filter=ACMR'])
  : git(['ls-files', '--cached', '--others', '--exclude-standard']);

const findings = [];
for (const path of paths) {
  if (SKIP.test(path)) continue;
  let text;
  try {
    if (statSync(path).size > MAX_BYTES) continue;
    text = staged ? execFileSync('git', ['show', `:${path}`], { encoding: 'utf8' }) : readFileSync(path, 'utf8');
  } catch {
    continue;
  }
  text.split('\n').forEach((line, i) => {
    for (const [label, re] of PATTERNS) {
      const match = line.match(re);
      if (match && !ALLOWED.test(line)) findings.push(`${path}:${i + 1}  ${label}`);
    }
  });
}

if (findings.length > 0) {
  console.error(`Possible secrets found (${findings.length}):\n  ${findings.join('\n  ')}`);
  console.error('Remove them, or mark synthetic values with FAKE or EXAMPLE.');
  process.exit(1);
}
console.log(`Secrets scan: ${paths.length} files checked, nothing found.`);
