import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { endpointEvidence, looksLikeBruno, parseBruno, parseJmeter, parseK6, parseSqlmap, looksLikeInsomnia, looksLikeTrivy, parseInsomnia, parseJunit, parseTestResults, parseTrivy, suiteTag, TOOL_READERS } from '../src/index.ts';

describe('test results import', () => {
  it('reads JUnit XML: passed, failed with message, skipped, suite from classname or testsuite', () => {
    const xml = `<?xml version="1.0"?><testsuites><testsuite name="api.orders">
      <testcase classname="tests.api.test_orders" name="GET /api/orders/{id} as another user is refused" time="0.1"><failure message="expected 403">AssertionError: got 200 &amp; body</failure></testcase>
      <testcase name="lists orders"/>
      <testcase name="slow one"><skipped message="flaky"/></testcase>
    </testsuite></testsuites>`;
    const r = parseTestResults(xml)!;
    expect(r.format).toBe('junit');
    expect(r.results).toEqual([
      { name: 'GET /api/orders/{id} as another user is refused', suite: 'tests.api.test_orders', result: 'failed', message: 'expected 403\nAssertionError: got 200 & body', method: 'GET', path: '/api/orders/{id}' },
      { name: 'lists orders', suite: 'api.orders', result: 'passed', message: '' },
      { name: 'slow one', suite: 'api.orders', result: 'skipped', message: 'flaky' },
    ]);
    expect(() => parseJunit('<!DOCTYPE x [<!ENTITY a "b">]><testsuite><testcase name="a"/></testsuite>')).toThrow(/DOCTYPE/);
    expect(suiteTag('tests.api.test_orders')).toBe('test-orders');
  });

  it('reads Newman JSON: one result per request, failed assertions as the message', () => {
    const doc = { collection: { info: { name: 'Shop API' } }, run: { executions: [
      { item: { name: 'Get order' }, request: { method: 'GET', url: { path: ['api', 'orders', '1'] } }, assertions: [{ assertion: 'Status is 200' }] },
      { item: { name: 'Other user is refused' }, request: { method: 'get', url: 'https://shop.test/api/orders/2?x=1' }, assertions: [{ assertion: 'Status is 403', error: { message: 'expected 200 to equal 403' } }] },
    ] } };
    const r = parseTestResults(JSON.stringify(doc))!;
    expect(r.format).toBe('newman');
    expect(r.results).toEqual([
      { name: 'Get order', suite: 'Shop API', result: 'passed', message: '', method: 'GET', path: '/api/orders/1' },
      { name: 'Other user is refused', suite: 'Shop API', result: 'failed', message: 'Status is 403: expected 200 to equal 403', method: 'GET', path: '/api/orders/2' },
    ]);
    expect(parseTestResults('{"a":1}')).toBeNull();
  });
});

describe('new readers', () => {
  it('reads an Insomnia export as declared endpoints', () => {
    const t = JSON.stringify({ _type: 'export', __export_format: 4, resources: [{ _type: 'request', method: 'post', url: '{{ _.base }}/api/login?x=1', name: 'Login' }, { _type: 'workspace' }] });
    expect(looksLikeInsomnia(t)).toBe(true);
    expect(parseInsomnia(t)).toEqual([expect.objectContaining({ method: 'POST', pathTemplate: '/api/login', source: 'insomnia', summary: 'Login' })]);
  });

  it('reads Trivy JSON: vulnerabilities, failed misconfigurations, secrets without values', () => {
    const t = JSON.stringify({ SchemaVersion: 2, ArtifactName: 'shop', Results: [{ Target: 'package-lock.json', Vulnerabilities: [{ VulnerabilityID: 'CVE-2024-1', PkgName: 'lodash', InstalledVersion: '4.17.0', FixedVersion: '4.17.21', Severity: 'HIGH', Title: 'Prototype pollution' }] }, { Target: 'Dockerfile', Misconfigurations: [{ ID: 'DS002', Title: 'Runs as root', Severity: 'MEDIUM', Status: 'FAIL' }, { ID: 'DS001', Title: 'ok', Status: 'PASS' }] }, { Target: 'app/.env', Secrets: [{ RuleID: 'aws-key', Title: 'AWS key', Severity: 'CRITICAL', StartLine: 3, Match: 'AKIA****' }] }] });
    expect(looksLikeTrivy(t)).toBe(true);
    expect(TOOL_READERS.find((r) => r.detect(t))?.id).toBe('trivy');
    const r = parseTrivy(t);
    expect(r.leads!.map((l) => [l.kind, l.severity, l.location])).toEqual([['code', 'high', 'package-lock.json'], ['code', 'medium', 'Dockerfile'], ['secret', 'critical', 'app/.env:3']]);
    expect(r.leads![0]!.title).toBe('lodash 4.17.0: CVE-2024-1 Prototype pollution');
    expect(JSON.stringify(r)).not.toContain('AKIA');
  });
});

describe('load-test and sqlmap readers', () => {
  const dir = join(import.meta.dirname, '..', '..', '..', 'examples');
  const read = (f: string) => readFileSync(join(dir, f), 'utf8');

  it('JMeter .jtl: one timed request per sample, method from the label', () => {
    const r = parseJmeter(read('tool-results/shoplab-jmeter.jtl'));
    expect(r.entries.map((e) => [e.request.method, e.request.url, e.response.status, e.time])).toEqual([
      ['GET', 'https://shop.shoplab.test/api/products', 200, 42],
      ['GET', 'https://shop.shoplab.test/api/orders/1001', 200, 2310],
      ['POST', 'https://shop.shoplab.test/api/login', 401, 15],
    ]);
  });

  it('k6 --out json: only request durations become entries', () => {
    const r = parseK6(read('tool-results/shoplab-k6.jsonl'));
    expect(r.entries.map((e) => [e.request.method, e.request.url, e.response.status, e.time])).toEqual([
      ['GET', 'https://shop.shoplab.test/api/products', 200, 38.5],
      ['GET', 'https://shop.shoplab.test/api/orders/1001', 200, 1210.2],
    ]);
  });

  it('sqlmap CSV: one finding to confirm per parameter, techniques spelled out', () => {
    const r = parseSqlmap(read('tool-results/shoplab-sqlmap.csv'));
    expect(r.findings.map((f) => [f.method, f.ruleId, f.severity])).toEqual([['GET', 'sqli:GET:search', 'high'], ['POST', 'sqli:POST:email', 'high']]);
    expect(r.findings[0]!.evidence).toContain('technique: boolean-based blind, time-based blind');
    expect(r.findings[1]!.evidence).toContain('note: time-based, slow');
  });

  it('Bruno collection: nested requests as declared endpoints', () => {
    const t = read('declared/shoplab-bruno.json');
    expect(looksLikeBruno(t)).toBe(true);
    expect(TOOL_READERS.filter((r) => r.detect(t))).toEqual([]);
    expect(parseBruno(t).map((e) => [e.method, e.pathTemplate, e.host, e.summary])).toEqual([
      ['GET', '/api/orders/1001', null, 'Get order'],
      ['POST', '/api/login', 'shop.shoplab.test', 'Login'],
    ]);
  });
});

describe('endpoint evidence for the local model', () => {
  it('sums up statuses by user, times, findings by severity and test results in a few lines', () => {
    const lines = endpointEvidence({
      calls: [{ status: 200, user: 'alice', ms: 40 }, { status: 200, user: 'bob', ms: 60 }, { status: 403, user: 'carol', ms: 900 }],
      findings: [{ source: 'nuclei', title: 'Exposed debug', severity: 'low', status: 'unverified' }, { source: 'manual', title: 'Bob reads Alice order', severity: 'high', status: 'confirmed' }, { source: 'ai', title: 'noise', severity: 'high', status: 'dismissed' }],
      cases: [{ number: 1, title: 'Owner reads order', result: 'passed', actual: null }, { number: 2, title: 'Other user refused', result: 'failed', actual: 'got 200\nwith body' }, { number: 3, title: 'later', result: 'not-run', actual: null }],
    });
    expect(lines).toEqual([
      'Stored requests: 3; statuses: 200 x2 (as alice, bob), 403 x1 (as carol)',
      'Response time: median 60 ms, slowest 900 ms',
      'Finding (high, confirmed): Bob reads Alice order',
      'Tool nuclei (low, unverified): Exposed debug',
      'Test TC-2 failed: Other user refused; actual: got 200 with body',
      'Test TC-1 passed: Owner reads order',
      'Test cases not run yet: 1',
    ]);
    expect(endpointEvidence({ calls: [], findings: [], cases: [] })).toEqual([]);
  });
});
