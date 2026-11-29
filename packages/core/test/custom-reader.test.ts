import { describe, expect, it } from 'vitest';
import { ReaderDefinition, readerMatches, runReader } from '../src/index.ts';

describe('custom tool readers', () => {
  it('reads JSON lines as findings with mapped fields and severity words', () => {
    const def = ReaderDefinition.parse({
      id: 'mytool',
      name: 'My scanner',
      format: 'jsonl',
      detect: { keys: ['check', 'target.url'] },
      produces: 'finding',
      map: { url: 'target.url', title: 'check', severity: 'level', ruleId: 'check', evidence: ['proof'] },
      severityMap: { P1: 'critical' },
    });
    const text = ['{"check":"open-redirect","target":{"url":"https://a.example.test/go?to=x"},"level":"P1","proof":"Location: https://evil.example.test"}', '{"check":"cors","target":{"url":"https://a.example.test/api"},"level":"warning"}', 'not json'].join('\n');
    expect(readerMatches(def, text)).toBe(true);
    expect(readerMatches(def, '{"other":1}')).toBe(false);
    const r = runReader(def, text);
    expect(r.tool).toBe('custom:mytool');
    expect(r.findings).toHaveLength(2);
    expect(r.findings[0]).toMatchObject({ title: 'open-redirect', severity: 'critical', url: 'https://a.example.test/go?to=x', evidence: ['Location: https://evil.example.test'] });
    expect(r.findings[1]!.severity).toBe('medium');
  });

  it('reads CSV as host leads and text lines through a named-group pattern', () => {
    const csvDef = ReaderDefinition.parse({ id: 'hosts-csv', name: 'Host list', format: 'csv', detect: { columns: ['hostname', 'port'] }, produces: 'lead', leadKind: 'service', map: { host: 'hostname', port: 'port', title: 'service' } });
    const csv = 'hostname,port,service\napi.example.test,8443,"https, admin"\n';
    expect(readerMatches(csvDef, csv)).toBe(true);
    const leads = runReader(csvDef, csv).leads!;
    expect(leads[0]).toMatchObject({ kind: 'service', title: 'https, admin', target: { host: 'api.example.test:8443' } });

    const lineDef = ReaderDefinition.parse({ id: 'probe-lines', name: 'Prober', format: 'lines', linePattern: '^(?<url>https?://\\S+) \\[(?<status>\\d{3})\\]', detect: { fileName: '^probe-.*\\.txt$' }, produces: 'traffic', map: { url: 'url', status: 'status' } });
    const lines = 'https://a.example.test/admin [403]\nnoise\nhttps://a.example.test/ [200]\n';
    expect(readerMatches(lineDef, lines, 'probe-1.txt')).toBe(true);
    expect(readerMatches(lineDef, lines, 'other.txt')).toBe(false);
    const t = runReader(lineDef, lines);
    expect(t.entries.map((e) => `${e.request.url} ${e.response.status}`)).toEqual(['https://a.example.test/admin 403', 'https://a.example.test/ 200']);
  });

  it('refuses definitions that cannot work or could hang', () => {
    const base = { id: 'x1', name: 'X tool', format: 'jsonl', detect: { keys: ['a'] }, produces: 'finding', map: { url: 'a' } };
    expect(ReaderDefinition.safeParse(base).success).toBe(true);
    expect(ReaderDefinition.safeParse({ ...base, detect: {} }).success).toBe(false);
    expect(ReaderDefinition.safeParse({ ...base, map: {} }).success).toBe(false);
    expect(ReaderDefinition.safeParse({ ...base, format: 'lines' }).success).toBe(false);
    expect(ReaderDefinition.safeParse({ ...base, format: 'lines', linePattern: '(a+)+$' }).success).toBe(false);
    expect(ReaderDefinition.safeParse({ ...base, id: 'Bad Id' }).success).toBe(false);
  });
});
