import { isObj, num, type Obj, str } from './tool-helpers.ts';
import { sarifPath } from './tools-more.ts';
import type { Severity, ToolLead, ToolResults } from './tools.ts';

/*
 * Infrastructure-as-code and cloud configuration scanners, in their own JSON
 * (their SARIF output is read by the SARIF reader). Each failed check is a
 * code lead with the file and line; nothing becomes traffic. Shapes follow
 * each tool's JSON layout (Checkov 3.4, KICS 2.2, tfsec 1.28 at the time).
 */

const MAX = 5000;
const SEV: Record<string, Severity> = { critical: 'critical', high: 'high', medium: 'medium', low: 'low', info: 'info', informational: 'info', trace: 'info' };
const sev = (v: unknown): Severity | undefined => SEV[String(v ?? '').toLowerCase()];
const where = (file: string | undefined, line: number | undefined) => (file ? `${sarifPath(file)}${line ? `:${line}` : ''}` : '(no location)');

/* ---------- Checkov (-o json): one object, or a list with one per framework ---------- */

const checkovRuns = (doc: unknown): Obj[] => (Array.isArray(doc) ? doc.filter(isObj) : isObj(doc) ? [doc] : []);

export const looksLikeCheckovJson = (text: string): boolean => {
  const t = text.trimStart();
  if (!t.startsWith('[') && !t.startsWith('{')) return false;
  try {
    const runs = checkovRuns(JSON.parse(t));
    return runs.length > 0 && runs.every((r) => typeof r['check_type'] === 'string' && isObj(r['results']));
  } catch {
    return false;
  }
};

export function parseCheckovJson(text: string): ToolResults {
  const leads: ToolLead[] = [];
  for (const run of checkovRuns(JSON.parse(text))) {
    const failed = isObj(run['results']) && Array.isArray(run['results']['failed_checks']) ? run['results']['failed_checks'].filter(isObj) : [];
    for (const c of failed) {
      if (leads.length >= MAX) break;
      const range = Array.isArray(c['file_line_range']) ? c['file_line_range'] : [];
      const graded = sev(c['severity']);
      leads.push({
        tool: 'checkov',
        kind: 'code',
        source: 'Checkov',
        ruleId: str(c['check_id'], 100) ?? 'check',
        title: str(c['check_name'], 200) ?? str(c['check_id'], 100) ?? 'Failed check',
        // Open-source Checkov grades nothing: medium, and the lead says so.
        severity: graded ?? 'medium',
        target: null,
        location: where(str(c['file_path'], 500), num(range[0])),
        ...(str(c['resource'], 200) && { detail: `Resource: ${str(c['resource'], 200)}` }),
        evidence: [`${String(run['check_type'])} check`, ...(graded ? [] : ['Checkov gives no severity: shown as medium']), ...(str(c['guideline'], 300) ? [`guideline: ${str(c['guideline'], 300)}`] : [])],
      });
    }
  }
  return { tool: 'checkov', entries: [], findings: [], leads };
}

/* ---------- KICS (--report-formats json) ---------- */

export const looksLikeKicsJson = (text: string): boolean => {
  const t = text.trimStart();
  if (!t.startsWith('{')) return false;
  try {
    const o = JSON.parse(t) as unknown;
    return isObj(o) && 'kics_version' in o && Array.isArray(o['queries']);
  } catch {
    return false;
  }
};

export function parseKicsJson(text: string): ToolResults {
  const doc = JSON.parse(text) as Obj;
  const leads: ToolLead[] = [];
  for (const q of (doc['queries'] as unknown[]).filter(isObj)) {
    const name = str(q['query_name'], 200) ?? 'KICS query';
    const description = str(q['description'], 1000);
    for (const f of (Array.isArray(q['files']) ? q['files'] : []).filter(isObj)) {
      if (leads.length >= MAX) break;
      leads.push({
        tool: 'kics',
        kind: 'code',
        source: 'KICS',
        // The query's name is the rule people read; its id is a UUID.
        ruleId: name,
        title: name,
        severity: sev(q['severity']) ?? 'medium',
        target: null,
        location: where(str(f['file_name'], 500), num(f['line'])),
        ...(description && { detail: description }),
        evidence: [
          ...[str(q['platform'], 50), str(q['category'], 80)].filter(Boolean).map((x) => String(x)),
          ...(str(f['expected_value'], 200) ? [`expected: ${str(f['expected_value'], 200)}`] : []),
          ...(str(f['actual_value'], 200) ? [`actual: ${str(f['actual_value'], 200)}`] : []),
        ],
      });
    }
  }
  return { tool: 'kics', entries: [], findings: [], leads };
}

/* ---------- tfsec (--format json) ---------- */

export const looksLikeTfsecJson = (text: string): boolean => {
  const t = text.trimStart();
  if (!t.startsWith('{')) return false;
  try {
    const o = JSON.parse(t) as unknown;
    if (!isObj(o) || !Array.isArray(o['results'])) return false;
    const first = o['results'].find(isObj);
    // An empty list is tfsec too when nothing else is in the file.
    return first ? 'rule_id' in first && 'long_id' in first && isObj(first['location']) : Object.keys(o).length === 1;
  } catch {
    return false;
  }
};

export function parseTfsecJson(text: string): ToolResults {
  const doc = JSON.parse(text) as Obj;
  const leads: ToolLead[] = [];
  for (const r of (doc['results'] as unknown[]).filter(isObj).slice(0, MAX)) {
    const loc = isObj(r['location']) ? r['location'] : {};
    leads.push({
      tool: 'tfsec',
      kind: 'code',
      source: 'tfsec',
      ruleId: str(r['long_id'], 150) ?? str(r['rule_id'], 100) ?? 'rule',
      title: str(r['rule_description'], 200) ?? str(r['description'], 200) ?? 'tfsec result',
      severity: sev(r['severity']) ?? 'medium',
      target: null,
      location: where(str(loc['filename'], 500), num(loc['start_line'])),
      ...(str(r['resolution'], 500) && { detail: `Fix: ${str(r['resolution'], 500)}` }),
      evidence: [str(r['resource'], 200) ? `resource: ${str(r['resource'], 200)}` : '', str(r['impact'], 200) ?? ''].filter(Boolean),
    });
  }
  return { tool: 'tfsec', entries: [], findings: [], leads };
}

/* ---------- ScoutSuite (scoutsuite-results/scoutsuite_results_<provider>-<account>.js) ---------- */

/** The report file is JavaScript that assigns the JSON to a variable; the JSON on its own is read too. */
const scoutJson = (text: string): Obj | null => {
  const t = text.trimStart();
  const start = t.startsWith('scoutsuite_results') ? t.indexOf('{') : t.startsWith('{') ? 0 : -1;
  if (start < 0) return null;
  try {
    const o = JSON.parse(t.slice(start)) as unknown;
    return isObj(o) && isObj(o['services']) && typeof o['provider_code'] === 'string' ? o : null;
  } catch {
    return null;
  }
};

export const looksLikeScoutSuite = (text: string): boolean => {
  const t = text.trimStart();
  if (t.startsWith('scoutsuite_results')) return true;
  return t.startsWith('{') && t.slice(0, 4000).includes('"provider_code"') && scoutJson(text) !== null;
};

const SCOUT_LEVEL: Record<string, Severity> = { danger: 'high', warning: 'medium' };

export function parseScoutSuite(text: string): ToolResults {
  const doc = scoutJson(text);
  if (!doc) throw new Error('expected a ScoutSuite results file (scoutsuite_results_*.js)');
  const provider = str(doc['provider_code'], 20)?.toUpperCase() ?? 'CLOUD';
  const account = str(doc['account_id'], 80) ?? str(doc['account'], 80) ?? 'account';
  const leads: ToolLead[] = [];
  for (const [service, s] of Object.entries(doc['services'] as Obj)) {
    if (!isObj(s) || !isObj(s['findings'])) continue;
    for (const [ruleId, f] of Object.entries(s['findings'])) {
      if (!isObj(f) || !(num(f['flagged_items']) ?? 0) || leads.length >= MAX) continue;
      const items = (Array.isArray(f['items']) ? f['items'] : []).filter((x): x is string => typeof x === 'string');
      const rationale = str(f['rationale'], 1000);
      const remediation = str(f['remediation'], 500);
      leads.push({
        tool: 'scoutsuite',
        kind: 'cloud',
        source: 'ScoutSuite',
        ruleId: ruleId.slice(0, 150),
        title: `${str(f['description'], 180) ?? ruleId} (${num(f['flagged_items'])} flagged)`,
        severity: SCOUT_LEVEL[String(f['level'] ?? '')] ?? 'low',
        // A cloud account is not a host in the scope: its leads are kept like code leads.
        target: null,
        location: `${provider} ${account} · ${str(f['service'], 40) ?? service}`,
        ...((rationale || remediation) && { detail: [rationale, remediation && `Fix: ${remediation}`].filter(Boolean).join('\n') }),
        evidence: items.slice(0, 10).map((i) => `item: ${i.slice(0, 200)}`),
      });
    }
  }
  return { tool: 'scoutsuite', entries: [], findings: [], leads };
}

/* ---------- Prowler (-M json-ocsf: a list of OCSF findings, passed and failed) ---------- */

const ocsfList = (text: string): Obj[] | null => {
  const t = text.trimStart();
  try {
    if (t.startsWith('[')) {
      const v = JSON.parse(t) as unknown;
      return Array.isArray(v) ? v.filter(isObj) : null;
    }
    if (t.startsWith('{')) return t.split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l) as Obj);
  } catch {
    return null;
  }
  return null;
};
const isProwler = (o: Obj | undefined) => Boolean(o && isObj(o['metadata']) && isObj(o['metadata']['product']) && String(o['metadata']['product']['name'] ?? '').toLowerCase() === 'prowler' && 'status_code' in o);

export const looksLikeProwler = (text: string): boolean => {
  const head = text.slice(0, 6000);
  if (!/"Prowler"|"prowler"/.test(head) || !head.includes('status_code')) return false;
  const list = ocsfList(text);
  return Boolean(list?.length && isProwler(list[0]));
};

const OCSF_SEV: Record<string, Severity> = { critical: 'critical', high: 'high', medium: 'medium', low: 'low', informational: 'info', info: 'info' };

export function parseProwler(text: string): ToolResults {
  const list = ocsfList(text) ?? [];
  // One lead per failed check, however many resources failed it (1,366 snapshots are one lead, not 1,366).
  const byCheck = new Map<string, { f: Obj; resources: string[]; count: number }>();
  for (const f of list) {
    if (!isProwler(f) || String(f['status_code']).toUpperCase() !== 'FAIL') continue;
    const code = str((f['metadata'] as Obj)['event_code'], 150) ?? 'check';
    const cloud = isObj(f['cloud']) ? f['cloud'] : {};
    const account = isObj(cloud['account']) ? str(cloud['account']['uid'], 80) : undefined;
    const key = `${code}|${account ?? ''}|${str(cloud['region'], 40) ?? ''}`;
    const e = byCheck.get(key) ?? { f, resources: [], count: 0 };
    e.count += 1;
    const r = Array.isArray(f['resources']) && isObj(f['resources'][0]) ? str(f['resources'][0]['uid'], 200) : undefined;
    if (r && e.resources.length < 10) e.resources.push(r);
    byCheck.set(key, e);
  }
  const leads: ToolLead[] = [];
  for (const { f, resources, count } of byCheck.values()) {
    if (leads.length >= MAX) break;
    const info = isObj(f['finding_info']) ? f['finding_info'] : {};
    const cloud = isObj(f['cloud']) ? f['cloud'] : {};
    const provider = (str(cloud['provider'], 20) ?? 'cloud').toUpperCase();
    const account = isObj(cloud['account']) ? str(cloud['account']['uid'], 80) : undefined;
    const fix = isObj(f['remediation']) ? str(f['remediation']['desc'], 500) : undefined;
    const risk = str(f['risk_details'], 800);
    leads.push({
      tool: 'prowler',
      kind: 'cloud',
      source: 'Prowler',
      ruleId: str((f['metadata'] as Obj)['event_code'], 150) ?? 'check',
      title: `${str(info['title'], 180) ?? str(f['message'], 180) ?? 'Failed check'}${count > 1 ? ` (${count} resources)` : ''}`,
      severity: OCSF_SEV[String(f['severity'] ?? '').toLowerCase()] ?? 'medium',
      target: null,
      location: [provider, account, str(cloud['region'], 40)].filter(Boolean).join(' · '),
      ...((risk || fix) && { detail: [risk, fix && `Fix: ${fix}`].filter(Boolean).join('\n') }),
      evidence: [str(f['status_detail'], 300) ?? '', ...resources.map((r) => `resource: ${r}`)].filter(Boolean),
    });
  }
  return { tool: 'prowler', entries: [], findings: [], leads };
}
