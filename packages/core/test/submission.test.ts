import { describe, expect, it } from 'vitest';
import { submissionMarkdown, type SubmissionInput } from '../src/index.ts';

const f: SubmissionInput = {
  title: 'Bob reads Alice\'s order',
  severity: 'high',
  endpoint: 'GET api.lab.test/api/orders/{id}',
  className: 'Broken access control (IDOR, BOLA, privilege)',
  cwe: 'CWE-639',
  cvss: 'CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N',
  cvssScore: 6.5,
  description: 'Orders are returned to any signed-in user.',
  steps: ['Sign in as Alice and open order 1001.', 'Repeat the request with Bob\'s session.'],
  evidence: '',
  poc: { blocks: [{ role: 'proof', caption: null, identity: 'Bob', status: 200, request: 'GET /api/orders/1001 HTTP/1.1', response: 'HTTP/1.1 200 OK', curl: "curl -i 'https://api.lab.test/api/orders/1001'" }], comparison: [] },
  attachments: ['screenshot.png'],
};

describe('submissions', () => {
  it('follow each platform\'s section order', () => {
    const headings = (p: Parameters<typeof submissionMarkdown>[1]) => submissionMarkdown(f, p).split('\n').filter((l) => l.startsWith('## '));
    expect(headings('hackerone')).toEqual(['## Summary', '## Steps To Reproduce', '## Supporting Material/References', '## Impact']);
    expect(headings('bugcrowd')).toEqual(['## Description', '## Proof of Concept', '## Impact']);
    expect(headings('intigriti')).toEqual(['## Description', '## Proof of concept', '## Impact', '## Recommended fix']);
    expect(headings('generic')).toEqual(['## Description', '## Steps to reproduce', '## Proof of concept', '## Impact']);
  });

  it('carry the weakness, severity, steps, proof and attachments, and leave impact to the researcher', () => {
    const md = submissionMarkdown(f, 'hackerone');
    expect(md).toContain('**Weakness:** Broken access control (IDOR, BOLA, privilege) (CWE-639)');
    expect(md).toContain('**Severity:** high (CVSS 6.5, `CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N`)');
    expect(md).toContain("2. Repeat the request with Bob's session.");
    expect(md).toContain('*1. Proof as Bob*');
    expect(md).toContain('Attached: screenshot.png');
    expect(md).toMatch(/## Impact\n\n_\(Write what an attacker could do/);
    expect(md).not.toMatch(/\n{3,}/);
  });
});

describe('submission: evidence level', () => {
  const base: SubmissionInput = { title: 'T', severity: 'high', endpoint: 'GET api.shoplab.test/api/orders/{id}', className: 'Access control', cwe: null, cvss: null, cvssScore: null, description: 'D', steps: ['s'], evidence: '', poc: { blocks: [], comparison: [] }, attachments: [] };

  it('asks for proof when a finding was confirmed by hand only, and the checks flag it', async () => {
    const { submissionChecks } = await import('../src/index.ts');
    const md = submissionMarkdown({ ...base, evidenceLevel: 'confirmed' }, 'hackerone');
    expect(md).toContain('_(add a captured request and response');
    expect(submissionChecks(md).some((c) => c.text.includes('placeholder like "(add …)"'))).toBe(true);
  });

  it('adds nothing when the proof is captured', () => {
    expect(submissionMarkdown({ ...base, evidenceLevel: 'demonstrated' }, 'hackerone')).not.toContain('add a captured request');
  });
});

describe('submission: developer tickets', () => {
  it('a GitHub issue says how to check the fix, from the captured proof', () => {
    const md = submissionMarkdown(f, 'github');
    expect(md.split('\n').filter((l) => l.startsWith('## '))).toEqual(['## What happens', '## Steps to reproduce', '## Evidence', '## Impact', '## How to fix', '## How to check the fix']);
    expect(md).toContain('Send the proof request again as Bob (above). Before the fix it answered 200; after the fix it must not give the same answer, and the baseline must still work.');
  });

  it('a Jira ticket uses Jira markup, keeps code as code, and suggests a priority and labels', async () => {
    const { submissionFields } = await import('../src/index.ts');
    const t = submissionMarkdown(f, 'jira');
    expect(t).toMatch(/^h1\. Bob reads Alice's order/);
    expect(t).toContain('h2. Steps to reproduce');
    expect(t).toContain('# Sign in as Alice and open order 1001.');
    expect(t).toContain('{code:none}\nGET /api/orders/1001 HTTP/1.1\n{code}');
    expect(t).toContain('{{GET api.lab.test/api/orders/{id}}}');
    expect(t).not.toContain('```');
    expect(submissionFields(f, 'jira')).toEqual(expect.arrayContaining([{ label: 'Summary', value: f.title }, { label: 'Priority (suggested)', value: 'High' }, { label: 'Labels', value: 'security, high, CWE-639' }]));
  });
});
