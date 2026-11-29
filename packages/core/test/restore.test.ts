import { describe, expect, it } from 'vitest';
import { collectSecrets, createRedactor, markersIn, rawRequestOf, restoreMarkers } from '../src/index.ts';
import { rawToHarEntry } from '../src/adapters/raw-http.ts';

const KEY = 'restore-key-FAKE-EXAMPLE-0123456789';
const r = createRedactor({ fingerprintKey: KEY });
const alice = 'GET /api/orders/1001?api_key=FAKEaliceKEY1234567890 HTTP/1.1\r\nHost: api.shop.test\r\nAuthorization: Bearer FAKEaliceTOKEN0123456789\r\nCookie: sid=FAKEaliceSESSION99; theme=dark\r\n\r\n';
const bob = 'GET /api/me HTTP/1.1\r\nHost: api.shop.test\r\nCookie: sid=FAKEbobSESSION77\r\n\r\n';
const o = (raw: string) => ({ raw, host: 'api.shop.test', port: 443, isTls: true });
/** What ScopeLace stores and shows in the request editor: the masked request. */
const stored = (raw: string) => rawRequestOf(r.entry(rawToHarEntry({ request: raw, response: null, isTls: true, host: 'api.shop.test', port: 443, startedAt: new Date(0) })));

describe('restoring real values for a replay', () => {
  it('fills every masked value of a request from its original', () => {
    const masked = stored(alice);
    expect(masked).not.toContain('FAKEalice');
    const out = restoreMarkers(masked, collectSecrets(KEY, [o(alice)]));
    expect(out.missing).toEqual([]);
    expect(out.restored).toBe(markersIn(masked).length);
    expect(out.text).toContain('Bearer FAKEaliceTOKEN0123456789');
    expect(out.text).toContain('sid=FAKEaliceSESSION99');
    expect(out.text).toContain('api_key=FAKEaliceKEY1234567890');
  });

  it('keeps your edits, and fills a swapped session from the other user\'s original', () => {
    const bobCookie = markersIn(stored(bob)).find((m) => m.startsWith('[REDACTED:cookie'))!;
    // The researcher changed the order ID and put Bob's session marker into Alice's request.
    const edited = stored(alice).replace('/api/orders/1001', '/api/orders/1002').replace(/sid=\[REDACTED:cookie:[0-9a-f]{8}\]/, `sid=${bobCookie}`);
    const onlyAlice = restoreMarkers(edited, collectSecrets(KEY, [o(alice)]));
    expect(onlyAlice.missing).toEqual([bobCookie]);
    const both = restoreMarkers(edited, collectSecrets(KEY, [o(alice), o(bob)]));
    expect(both.missing).toEqual([]);
    expect(both.text).toContain('GET /api/orders/1002?');
    expect(both.text).toContain('sid=FAKEbobSESSION77');
    expect(both.text).not.toContain('FAKEaliceSESSION99');
  });

  it('leaves unknown markers masked rather than guessing', () => {
    const out = restoreMarkers('X-Token: [REDACTED:token:00000000]', new Map());
    expect(out).toEqual({ text: 'X-Token: [REDACTED:token:00000000]', restored: 0, missing: ['[REDACTED:token:00000000]'] });
  });
});
