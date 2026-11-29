import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TOOL_READERS } from '../src/adapters/tool-readers.ts';

// Shapes follow each tool's JSON layout; names and text are our own.
const read = (text: string) => {
  const r = TOOL_READERS.find((x) => x.detect(text));
  return { id: r?.id, out: r?.parse(text) };
};

describe('infrastructure-as-code scanners in their own JSON', () => {
  it('Checkov -o json: a list per framework; ungraded checks are medium and say so', () => {
    const doc = [
      { check_type: 'kubernetes', results: { failed_checks: [{ check_id: 'LAB_K8S_003', check_name: 'Container has no memory limit set', file_path: '/iac/deploy.yaml', file_line_range: [2, 15], resource: 'Deployment.default.shoplab', severity: null, guideline: 'https://docs.example/k8s-11' }] }, summary: {} },
      { check_type: 'terraform', results: { failed_checks: [{ check_id: 'LAB_DB_001', check_name: 'Database open to the internet', file_path: '/iac/main.tf', file_line_range: [18, 25], severity: 'HIGH' }] }, summary: {} },
    ];
    const { id, out } = read(JSON.stringify(doc));
    expect(id).toBe('checkov');
    expect(out!.leads!.map((l) => [l.ruleId, l.severity, l.location])).toEqual([['LAB_K8S_003', 'medium', '/iac/deploy.yaml:2'], ['LAB_DB_001', 'high', '/iac/main.tf:18']]);
    expect(out!.leads![0]!.evidence).toContain('Checkov gives no severity: shown as medium');
  });
  it('KICS json: one lead per file match, named by the query', () => {
    const doc = { kics_version: 'v2.2.1', queries: [{ query_name: 'Database open to the internet', query_id: '00000000-0000-4000-8000-000000000002', severity: 'CRITICAL', platform: 'Terraform', category: 'Insecure Configurations', files: [{ file_name: '../../path/main.tf', line: 27, expected_value: 'false', actual_value: 'true' }] }] };
    const { id, out } = read(JSON.stringify(doc));
    expect(id).toBe('kics');
    expect(out!.leads![0]).toMatchObject({ ruleId: 'Database open to the internet', severity: 'critical', location: 'path/main.tf:27', target: null });
  });
  it('tfsec json: results with a location', () => {
    const doc = { results: [{ rule_id: 'LAB-0099', long_id: 'lab-net-missing-description', rule_description: 'The network rule has no description.', severity: 'LOW', resource: 'aws_security_group.web', resolution: 'Add a description', location: { filename: '/work/iac/main.tf', start_line: 13, end_line: 21 } }] };
    const { id, out } = read(JSON.stringify(doc));
    expect(id).toBe('tfsec');
    expect(out!.leads![0]).toMatchObject({ ruleId: 'lab-net-missing-description', severity: 'low', location: '/work/iac/main.tf:13' });
  });
});

describe('cloud account checks (written for the shoplab practice files)', () => {
  const sample = (f: string) => readFileSync(new URL(`../../../examples/tool-results/${f}`, import.meta.url), 'utf8');
  it('ScoutSuite: the results .js file, one lead per rule that flagged something', () => {
    const { id, out } = read(sample('shoplab-scoutsuite.js'));
    expect(id).toBe('scoutsuite');
    expect(out!.leads!.length).toBeGreaterThan(0);
    expect(out!.leads!.every((l) => l.kind === 'cloud' && l.target === null && l.location.startsWith('AWS 123456789012'))).toBe(true);
  });
  it('Prowler json-ocsf: failed checks only, one lead per check with how many resources failed it', () => {
    const { id, out } = read(sample('shoplab-prowler.ocsf.json'));
    expect(id).toBe('prowler');
    const leads = out!.leads!;
    expect(leads.map((l) => l.severity).sort()).toEqual(['critical', 'critical', 'high', 'high']);
    expect(leads.find((l) => l.ruleId === 'lab_snapshots_encrypted')!.title).toMatch(/\(2 resources\)$/);
    expect(leads.every((l) => l.kind === 'cloud' && l.location === 'AWS · 123456789012 · us-east-1')).toBe(true);
  });
});
