import { pocMarkdown, type PocBlock } from './poc.ts';

/**
 * One confirmed finding written as a bug-bounty submission, in the section
 * order each platform's report form uses. Plain Markdown to paste into the
 * form; everything comes from the finding and stays redacted. Impact is the
 * researcher's to write: a placeholder says so.
 */

export type Platform = 'hackerone' | 'bugcrowd' | 'intigriti' | 'yeswehack' | 'generic' | 'github' | 'jira';
export const PLATFORMS: { id: Platform; label: string }[] = [
  { id: 'hackerone', label: 'HackerOne' },
  { id: 'bugcrowd', label: 'Bugcrowd' },
  { id: 'intigriti', label: 'Intigriti' },
  { id: 'yeswehack', label: 'YesWeHack' },
  { id: 'generic', label: 'Generic / email' },
  { id: 'github', label: 'GitHub / GitLab issue' },
  { id: 'jira', label: 'Jira ticket' },
];

export interface SubmissionInput {
  title: string;
  severity: string;
  endpoint: string;
  className: string;
  cwe: string | null;
  cvss: string | null;
  cvssScore: number | null;
  description: string;
  steps: string[];
  evidence: string;
  poc: { blocks: PocBlock[]; comparison: string[] };
  attachments: string[];
  /** Standard remediation advice, when known. */
  fix?: string;
  /** demonstrated: a captured proof request is linked; confirmed: confirmed by hand only. */
  evidenceLevel?: 'demonstrated' | 'confirmed';
}

const IMPACT = '_(Write what an attacker could do and to whom, in the program’s terms: data read or changed, accounts affected, money, scale. Be specific and do not overstate.)_';

export function submissionMarkdown(f: SubmissionInput, platform: Platform): string {
  const sev = `${f.severity}${f.cvssScore !== null ? ` (CVSS ${f.cvssScore.toFixed(1)}${f.cvss ? `, \`${f.cvss}\`` : ''})` : ''}`;
  const weakness = `${f.className}${f.cwe ? ` (${f.cwe})` : ''}`;
  const steps = f.steps.length ? f.steps.map((s, i) => `${i + 1}. ${s}`) : ['1. _(add the steps)_'];
  const poc = pocMarkdown(f.poc.blocks, f.poc.comparison).map((l) => l.replace(/^\*\*Proof of concept\*\*$/, ''));
  // Without a captured proof the text says so, as a placeholder the checks flag before sending.
  const noProof = f.evidenceLevel === 'confirmed' && f.poc.blocks.length === 0 ? ['_(add a captured request and response, or describe exactly what you observed: triagers usually ask for proof)_', ''] : [];
  const evidence = [...(f.evidence ? [f.evidence, ''] : []), ...noProof];
  const files = f.attachments.length ? ['Attached: ' + f.attachments.join(', '), ''] : [];

  // For the team fixing it: how to know the fix works, from what was captured.
  const proof = f.poc.blocks.find((b) => b.role === 'proof');
  const retest = proof
    ? [`Send the proof request again${proof.identity ? ` as ${proof.identity}` : ''} (above). Before the fix it answered ${proof.status}; after the fix it must not give the same answer, and the baseline must still work.`]
    : ['Repeat the steps to reproduce: the issue is fixed when they no longer lead to the result described above.'];
  const head: Record<Platform, string[]> = {
    hackerone: [`**Title:** ${f.title}`, `**Asset:** \`${f.endpoint}\``, `**Weakness:** ${weakness}`, `**Severity:** ${sev}`],
    bugcrowd: [`**Summary title:** ${f.title}`, `**Target:** \`${f.endpoint}\``, `**Technical severity (your estimate; Bugcrowd assigns VRT priority):** ${sev}`, `**VRT category (pick the closest):** ${weakness}`],
    intigriti: [`**Title:** ${f.title}`, `**Endpoint / domain:** \`${f.endpoint}\``, `**Type:** ${weakness}`, `**Severity:** ${sev}`],
    yeswehack: [`**Title:** ${f.title}`, `**Scope:** \`${f.endpoint}\``, `**Bug type:** ${weakness}`, `**CVSS:** ${f.cvss ? `\`${f.cvss}\` (${f.cvssScore?.toFixed(1)})` : sev}`],
    generic: [`# ${f.title}`, '', `- Endpoint: \`${f.endpoint}\``, `- Class: ${weakness}`, `- Severity: ${sev}`],
    github: [`# ${f.title}`, '', `**Severity:** ${sev} · **Class:** ${weakness} · **Endpoint:** \`${f.endpoint}\``],
    jira: [`# ${f.title}`, '', `**Severity:** ${sev} · **Class:** ${weakness} · **Endpoint:** \`${f.endpoint}\``],
  };
  const sections: Record<Platform, [string, string[]][]> = {
    hackerone: [['Summary', [f.description]], ['Steps To Reproduce', steps], ['Supporting Material/References', [...evidence, ...poc, ...files]], ['Impact', [IMPACT]]],
    bugcrowd: [['Description', [f.description]], ['Proof of Concept', [...steps, '', ...evidence, ...poc, ...files]], ['Impact', [IMPACT]]],
    intigriti: [['Description', [f.description]], ['Proof of concept', [...steps, '', ...evidence, ...poc, ...files]], ['Impact', [IMPACT]], ['Recommended fix', [f.fix || '_(optional: how the program could fix it)_']]],
    yeswehack: [['Description', [f.description]], ['Exploitation', [...steps, '', ...evidence, ...poc, ...files]], ['Risk', [IMPACT]], ['Remediation', [f.fix || '_(optional: how the program could fix it)_']]],
    generic: [['Description', [f.description]], ['Steps to reproduce', steps], ['Proof of concept', [...evidence, ...poc, ...files]], ['Impact', [IMPACT]], ...(f.fix ? [['How to fix', [f.fix]] as [string, string[]]] : [])],
    github: [['What happens', [f.description]], ['Steps to reproduce', steps], ['Evidence', [...evidence, ...poc, ...files]], ['Impact', [IMPACT]], ['How to fix', [f.fix || '_(add how to fix it)_']], ['How to check the fix', retest]],
    jira: [['What happens', [f.description]], ['Steps to reproduce', steps], ['Evidence', [...evidence, ...poc, ...files]], ['Impact', [IMPACT]], ['How to fix', [f.fix || '_(add how to fix it)_']], ['How to check the fix', retest]],
  };
  const out = [...head[platform], ''];
  for (const [h, body] of sections[platform]) out.push(`## ${h}`, '', ...body, '');
  const md = out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
  return platform === 'jira' ? markdownToJira(md) : md;
}

/**
 * Jira's wiki markup from the Markdown above: headings, bold, inline code,
 * code blocks and bullets. Code blocks are kept as they are inside {code}.
 */
export function markdownToJira(md: string): string {
  const out: string[] = [];
  let inCode = false;
  for (const line of md.split('\n')) {
    const fence = /^```(\w*)\s*$/.exec(line);
    if (fence) {
      out.push(inCode ? '{code}' : fence[1] ? `{code:${fence[1] === 'sh' ? 'bash' : fence[1] === 'http' ? 'none' : fence[1]}}` : '{code}');
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      out.push(line);
      continue;
    }
    let l = line;
    const h = /^(#{1,6}) (.*)$/.exec(l);
    if (h) l = `h${h[1]!.length}. ${h[2]}`;
    l = l.replace(/^- /, '* ').replace(/^(\d+)\. /, '# ');
    l = l.replace(/`([^`]+)`/g, '{{$1}}').replace(/\*\*([^*]+)\*\*/g, '*$1*');
    out.push(l);
  }
  return out.join('\n');
}

/** The fields platforms ask for apart from the text body, to copy one by one into their form. */
export function submissionFields(f: SubmissionInput, platform: Platform): { label: string; value: string }[] {
  const weakness = `${f.className}${f.cwe ? ` (${f.cwe})` : ''}`;
  const asset = { hackerone: 'Asset', bugcrowd: 'Target', intigriti: 'Endpoint / domain', yeswehack: 'Scope', generic: 'Endpoint', github: 'Endpoint', jira: 'Component / endpoint' }[platform];
  const type = { hackerone: 'Weakness', bugcrowd: 'VRT category', intigriti: 'Type', yeswehack: 'Bug type', generic: 'Class', github: 'Class', jira: 'Class' }[platform];
  return [
    { label: platform === 'jira' ? 'Summary' : 'Title', value: f.title },
    { label: asset, value: f.endpoint },
    { label: type, value: weakness },
    { label: platform === 'jira' ? 'Priority (suggested)' : 'Severity', value: platform === 'jira' ? ({ critical: 'Highest', high: 'High', medium: 'Medium', low: 'Low' } as Record<string, string>)[f.severity] ?? 'Lowest' : f.severity },
    ...(platform === 'github' || platform === 'jira' ? [{ label: 'Labels', value: ['security', f.severity, ...(f.cwe ? [f.cwe] : [])].join(', ') }] : []),
    ...(f.cvss ? [{ label: 'CVSS vector', value: f.cvss }] : []),
  ];
}

/** Things to fix before sending, read from the text the researcher is about to paste. */
export function submissionChecks(text: string): { level: 'block' | 'warn'; text: string }[] {
  const out: { level: 'block' | 'warn'; text: string }[] = [];
  if (text.includes('_(Write what an attacker could do')) out.push({ level: 'block', text: 'Impact is still the placeholder: write what an attacker could do, to whom, at what scale.' });
  if (/_\((add|optional)[^()]*\)_/.test(text)) out.push({ level: 'warn', text: 'A placeholder like "(add …)" is still in the text.' });
  if (/\[REDACTED:[a-z0-9-]+:[0-9a-f]{8}\]/.test(text)) out.push({ level: 'warn', text: 'Masked values ([REDACTED:…]) are in the text: keep them masked, or replace them with values from your own test accounts. Never paste a real user\u2019s secret.' });
  if (!/```http|HTTP\/\d/.test(text)) out.push({ level: 'warn', text: 'No request / response is shown: triagers reproduce faster with one.' });
  const words = text.split(/\s+/).filter(Boolean).length;
  if (words < 80) out.push({ level: 'warn', text: `Only ${words} words: most accepted reports explain the steps and impact in more detail.` });
  if (/\b(critical|severe)\b/i.test(text) && !/impact/i.test(text)) out.push({ level: 'warn', text: 'A high severity is claimed without an impact section.' });
  return out;
}
