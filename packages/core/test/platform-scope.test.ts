import { describe, expect, it } from 'vitest';
import { parsePlatformScope, scopeLine } from '../src/index.ts';

describe('platform scope import', () => {
  it('reads HackerOne scope CSV, quotes and all', () => {
    const csv = [
      'identifier,asset_type,instruction,eligible_for_bounty,eligible_for_submission,availability_requirement,confidentiality_requirement,integrity_requirement,max_severity,system_tags,created_at,updated_at',
      '*.example.test,WILDCARD,"Main apps, all subdomains",true,true,,,,critical,,2026-01-01,2026-01-01',
      'https://api.example.test/v2/*,URL,,true,true,,,,high,,,',
      'com.example.app,GOOGLE_PLAY_APP_ID,,true,true,,,,,,,',
      'status.example.test,URL,Third party,false,false,,,,,,,',
    ].join('\n');
    const r = parsePlatformScope(csv);
    expect(r.platform).toBe('hackerone');
    expect(r.include).toEqual(['*.example.test', 'https://api.example.test/v2/']);
    expect(r.exclude).toEqual(['status.example.test']);
    expect(r.skipped).toEqual([{ target: 'com.example.app', type: 'GOOGLE_PLAY_APP_ID', inScope: true }]);
    expect(r.notes[0]).toContain('Main apps, all subdomains');
  });

  it('reads one program from bounty-targets-data (Bugcrowd, Intigriti, YesWeHack shapes)', () => {
    const bugcrowd = { name: 'Example', url: 'https://bugcrowd.com/example', targets: { in_scope: [{ type: 'website', target: 'app.example.test', uri: 'https://app.example.test', name: 'app' }], out_of_scope: [{ type: 'website', target: 'blog.example.test', uri: '', name: 'blog' }] } };
    const b = parsePlatformScope(JSON.stringify(bugcrowd));
    expect(b).toMatchObject({ platform: 'bugcrowd', name: 'Example', include: ['app.example.test'], exclude: ['blog.example.test'] });
    const intigriti = { name: 'Ex', company_handle: 'ex', handle: 'ex', url: 'https://app.intigriti.com/programs/ex/ex', targets: { in_scope: [{ type: 'url', endpoint: 'https://shop.example.test', description: 'Shop', impact: 'Tier 1' }, { type: 'android', endpoint: 'com.ex', description: '', impact: '' }], out_of_scope: [] } };
    const i = parsePlatformScope(JSON.stringify(intigriti));
    expect(i).toMatchObject({ platform: 'intigriti', include: ['shop.example.test'] });
    expect(i.skipped).toHaveLength(1);
    const ywh = [{ id: 'x', name: 'YWH', targets: { in_scope: [{ target: '*.ywh.example.test', type: 'web-application' }], out_of_scope: [] } }];
    expect(parsePlatformScope(JSON.stringify(ywh))).toMatchObject({ platform: 'yeswehack', include: ['*.ywh.example.test'] });
  });

  it('reads the HackerOne API structured_scopes JSON', () => {
    const api = { data: [{ id: '1', type: 'structured-scope', attributes: { asset_identifier: 'api.example.test', asset_type: 'URL', eligible_for_submission: true } }, { id: '2', attributes: { asset_identifier: 'legacy.example.test', asset_type: 'URL', eligible_for_submission: false } }] };
    expect(parsePlatformScope(JSON.stringify(api))).toMatchObject({ platform: 'hackerone', include: ['api.example.test'], exclude: ['legacy.example.test'] });
  });

  it('turns platform targets into wizard lines and refuses nonsense', () => {
    expect(scopeLine('https://example.test/*')).toBe('example.test');
    expect(scopeLine('https://*.example.test')).toBe('*.example.test');
    expect(scopeLine('example.test/api/*')).toBe('https://example.test/api/');
    expect(scopeLine('Example.test:8443')).toBe('example.test:8443');
    expect(scopeLine('all our stuff')).toBeNull();
    expect(() => parsePlatformScope('hello')).toThrow(/Not a format/);
    expect(parsePlatformScope('identifier,asset_type\n"a.example.test, b.example.test",URL').include).toEqual(['a.example.test', 'b.example.test']);
  });
});
