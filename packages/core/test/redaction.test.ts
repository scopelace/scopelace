import { describe, expect, it } from 'vitest';
import { createRedactor, type HarEntry } from '../src/index.ts';

const r = createRedactor({ fingerprintKey: 'test-key-FAKE-EXAMPLE-0123456789' });
const MARK = /\[REDACTED:[a-z-]+:[0-9a-f]{8}\]/;

describe('redaction: values', () => {
  it('gives the same secret the same fingerprint, and different secrets different ones', () => {
    expect(r.value('token', 'FAKE-A')).toBe(r.value('token', 'FAKE-A'));
    expect(r.value('token', 'FAKE-A')).not.toBe(r.value('token', 'FAKE-B'));
  });

  it('fingerprints depend on the installation key', () => {
    const other = createRedactor({ fingerprintKey: 'another-key-FAKE-EXAMPLE-987654' });
    expect(other.value('token', 'FAKE-A')).not.toBe(r.value('token', 'FAKE-A'));
  });

  it('refuses a short key', () => {
    expect(() => createRedactor({ fingerprintKey: 'short' })).toThrow();
  });
});

describe('redaction: headers', () => {
  const out = Object.fromEntries(
    r
      .headers([
        { name: 'Authorization', value: 'Bearer FAKEtokenEXAMPLE12345' },
        { name: 'Cookie', value: 'session=FAKE-SESSION; theme=dark' },
        { name: 'Set-Cookie', value: 'session=FAKE-SESSION; Path=/; HttpOnly; Secure; SameSite=Lax' },
        { name: 'X-Api-Key', value: 'FAKE-API-KEY-EXAMPLE' },
        { name: 'X-Debug', value: 'contact alice@example.com' },
        { name: 'Accept', value: 'application/json' },
      ])
      .map((h) => [h.name, h.value]),
  );

  it('keeps the auth scheme and masks the credential', () => {
    expect(out.Authorization).toMatch(/^Bearer \[REDACTED:token:[0-9a-f]{8}\]$/);
  });

  it('keeps cookie names, masks every cookie value', () => {
    expect(out.Cookie).toMatch(/^session=\[REDACTED:cookie:\w{8}\]; theme=\[REDACTED:cookie:\w{8}\]$/);
  });

  it('keeps Set-Cookie attributes for teaching cookie flags', () => {
    expect(out['Set-Cookie']).toMatch(/^session=\[REDACTED:cookie:\w{8}\]; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
  });

  it('links the Cookie and Set-Cookie values of the same session', () => {
    expect(out.Cookie!.slice(0, 35)).toBe(out['Set-Cookie']!.slice(0, 35));
  });

  it('masks API-key headers and personal data in other headers', () => {
    expect(out['X-Api-Key']).toMatch(MARK);
    expect(out['X-Debug']).toMatch(/^contact \[REDACTED:email:\w{8}\]$/);
    expect(out.Accept).toBe('application/json');
  });
});

describe('redaction: URLs', () => {
  it('masks secret query parameters and keeps the others', () => {
    const u = new URL(r.url('https://api.shoplab.test/cb?access_token=FAKE123EXAMPLE&page=2'));
    expect(u.searchParams.get('access_token')).toMatch(MARK);
    expect(u.searchParams.get('page')).toBe('2');
  });

  it('masks credentials in the URL', () => {
    const out = r.url('https://bob:FAKE-PASS@api.shoplab.test/');
    expect(out).not.toContain('bob');
    expect(out).not.toContain('FAKE-PASS');
  });

  it('masks emails in paths', () => {
    expect(r.url('https://api.shoplab.test/users/alice@example.com/profile')).not.toContain('alice');
  });

  it('leaves clean URLs untouched', () => {
    const url = 'https://api.shoplab.test/api/products?category=books&page=1';
    expect(r.url(url)).toBe(url);
  });
});

describe('redaction: bodies', () => {
  it('masks secret JSON fields at any depth, keeping keys and coupon codes', () => {
    const out = JSON.parse(
      r.text(
        JSON.stringify({ user: { email: 'alice@example.com', password: 'FAKE-PW' }, code: 'WELCOME10', pin: 1234 }),
        'application/json',
      ),
    ) as { user: { email: string; password: string }; code: string; pin: string };
    expect(out.user.password).toMatch(MARK);
    expect(out.user.email).toMatch(MARK);
    expect(out.pin).toMatch(MARK);
    expect(out.code).toBe('WELCOME10');
  });

  it('keeps the original formatting of JSON with nothing to mask', () => {
    const pretty = '{\n  "items": [1, 2, 3]\n}';
    expect(r.text(pretty, 'application/json')).toBe(pretty);
  });

  it('masks form-encoded secrets', () => {
    const out = r.text('username=alice&password=FAKE-PW&remember=1', 'application/x-www-form-urlencoded');
    expect(out).toMatch(/^username=alice&password=\[REDACTED:field:\w{8}\]&remember=1$/);
  });

  it.each([
    ['JWT', 'token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJGQUtFIn0.FAKE-SIGNATURE-EXAMPLE'],
    ['AWS key', 'key AKIAIOSFODNN7EXAMPLE'],
    ['GitHub token', 'ghp_FAKEEXAMPLE0123456789abcdefghijklmnopq'],
    ['private key', '-----BEGIN PRIVATE KEY-----\nFAKEEXAMPLE\n-----END PRIVATE KEY-----'],
    ['card number', 'card 4111 1111 1111 1111'],
    ['key=value secret in text', 'debug: client_secret=FAKEsecretEXAMPLE'],
  ])('masks a %s in free text', (_label, input) => {
    const out = r.text(input);
    expect(out).toMatch(MARK);
    expect(out).not.toContain('FAKE');
  });

  it('does not mistake ordinary numbers for card numbers', () => {
    expect(r.text('order 1234567890123 shipped')).toBe('order 1234567890123 shipped');
  });
});

describe('redaction: whole HAR entries', () => {
  const entry = {
    startedDateTime: '2026-11-19T10:00:00.000Z',
    time: 1,
    _initiator: { note: 'tool-specific field with alice@example.com' },
    request: {
      method: 'POST',
      url: 'https://api.shoplab.test/api/login?api_key=FAKE-KEY',
      headers: [{ name: 'Content-Type', value: 'application/x-www-form-urlencoded' }],
      queryString: [{ name: 'api_key', value: 'FAKE-KEY' }],
      postData: {
        mimeType: 'application/x-www-form-urlencoded',
        text: 'email=alice%40example.com&password=FAKE-PW',
        params: [
          { name: 'email', value: 'alice@example.com' },
          { name: 'password', value: 'FAKE-PW' },
        ],
      },
    },
    response: {
      status: 200,
      headers: [],
      content: {
        mimeType: 'application/json',
        encoding: 'base64',
        text: Buffer.from('{"token":"FAKE-TOKEN"}').toString('base64'),
      },
    },
  } as unknown as HarEntry;

  const out = r.entry(entry);
  const all = JSON.stringify(out);

  it('leaves no secret anywhere, including fields it does not know', () => {
    expect(all).not.toContain('FAKE');
    expect(all).not.toContain('alice');
  });

  it('decodes and redacts base64 text bodies', () => {
    expect(out.response.content.encoding).toBeUndefined();
    expect(out.response.content.text).toMatch(MARK);
  });

  it('replaces binary bodies with a marker', () => {
    const bin = r.entry({
      ...entry,
      response: { ...entry.response, content: { mimeType: 'image/png', encoding: 'base64', text: 'iVBORw0KGgo=' } },
    });
    expect(bin.response.content.text).toBe('[REDACTED:binary-body]');
  });

  it('is idempotent', () => {
    expect(r.entry(out)).toEqual(out);
  });

  it('does not change the input', () => {
    expect(JSON.stringify(entry)).toContain('FAKE-PW');
  });
});

describe('redaction: idempotent', () => {
  it('redacting already-redacted text changes nothing', () => {
    const inputs = [
      'session cookie Bearer abcdefghijklmnop1234 seen',
      'token: s3cr3t-value-FAKE-EXAMPLE and password=hunter2-FAKE',
      'value: [REDACTED:secret-token:0123abcd] from gitleaks',
      '{"api_key":"FAKE-EXAMPLE-key-0001","note":"x"}',
    ];
    for (const s of inputs) {
      const once = r.text(s);
      expect(r.text(once)).toBe(once);
      expect(once).not.toMatch(/\[REDACTED:[a-z-]+:\[REDACTED/);
    }
  });
});

describe('GraphQL documents', () => {
  it('keeps variable references and type declarations, masks literal secrets', () => {
    const q = 'mutation Login($email: String!, $password: String!) { login(email: $email, password: $password) { token } }';
    expect(r.text(q)).toBe(q);
    expect(r.text('mutation { login(email: "a", password: "hunter2-FAKE") { token } }')).not.toContain('hunter2-FAKE');
    expect(r.text('{ "password": "Secret1!" }')).not.toContain('Secret1!');
    expect(r.text('password=Password1!')).not.toContain('Password1!');
    expect(r.text('$password: Password1!')).not.toContain('Password1!');
  });
});

describe('more secret formats', () => {
  it('masks code-hosting, package, payment, cloud and webhook secrets by kind', () => {
    const red = createRedactor({ fingerprintKey: 'test-key-0123456789abcdef' });
    // Synthetic values, assembled here so no real-looking key sits in the source.
    const x = (n: number, c = 'a') => c.repeat(n);
    const samples: [string, string][] = [
      ['gitlab-token', 'glpat-' + x(20, 'F')],
      ['npm-token', 'npm_' + x(36, 'E')],
      ['sendgrid-key', 'SG.' + x(22, 'b') + '.' + x(43, 'c')],
      ['shopify-token', 'shpat_' + x(32, 'f')],
      ['digitalocean-token', 'dop_v1_' + x(64, 'e')],
      ['square-token', 'sq0atp-' + x(22, 'Q')],
      ['google-oauth', 'ya29.' + x(30, 'g')],
      ['webhook-url', 'https://hooks.slack.com/services/' + x(9, 'T') + '/' + x(9, 'B') + '/' + x(24, 'x')],
    ];
    for (const [kind, value] of samples) {
      const out = red.text(`{"note":"here ${value} end"}`, 'application/json');
      expect(out, kind).toContain(`[REDACTED:${kind}:`);
      expect(out, kind).not.toContain(value);
    }
  });
});

describe('redaction: ScopeLace ingest keys', () => {
  it('masks ingest keys (sli_) pasted into text', () => {
    const out = r.text('keys: sli_FAKEkeyEXAMPLEFAKEkeyEXAMPLEFAKE0 and sli_FAKEkeyEXAMPLEFAKEkeyEXAMPLEFAKE1', 'text/plain');
    expect(out).not.toContain('FAKEkeyEXAMPLE');
    expect(out.match(/\[REDACTED:scopelace-key:[0-9a-f]{8}\]/g)).toHaveLength(2);
  });
});

describe('redaction: more formats (security review part 2)', () => {
  it.each([
    ['Stripe test key', 'key sk_test_FAKEexampleonly0123456789ab', 'FAKEexamp'],
    ['Twilio API key', `sid SK${'0a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d'}`, '0a1b2c3d4e5f6a7b'],
    ['Hugging Face token', ['hf', 'FAKEabcdefghijklmnopqrstuvwxyzABCD'].join('_'), 'abcdefghijklmnop'], // built at run time so a secret scanner does not mistake the invented value for a real one
    ['Mailgun key', `api key-${'0123456789abcdef0123456789abcdef'}`, '0123456789abcdef0123'],
    ['Google refresh token', '1//0FAKEgsdfgsdfgsdfgsdfgsdfgsdfgsdfgsdfgsdfg', 'gsdfgsdfgsdfgsdfgsdf'],
    ['Azure AccountKey', 'DefaultEndpointsProtocol=https;AccountName=x;AccountKey=FAKEbase64Key0123456789==;EndpointSuffix=core', 'FAKEbase64Key'],
    ['AWS secret with spaces', 'aws_secret_access_key = FAKEwJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLE', 'FAKEwJalrXUtnFEMI'],
    ['IBAN (valid check digits)', 'IBAN DE89 3704 0044 0532 0130 00', '0532 0130'],
    ['labelled SSN', 'SSN: 078-05-1120', '078-05-1120'],
    ['phone field', '{"phone":"+1 415 555 0100"}', '415 555'],
  ])('%s', (_label, input, secret) => {
    const out = r.text(input, 'text/plain');
    expect(out).not.toContain(secret);
    expect(out).toMatch(MARK);
  });

  it('leaves look-alikes alone: an invalid IBAN, unlabelled 3-2-4 digits, a short key- word', () => {
    expect(r.text('ref DE00 3704 0044 0532 0130 00', 'text/plain')).toBe('ref DE00 3704 0044 0532 0130 00');
    expect(r.text('order 123-45-6789 shipped', 'text/plain')).toBe('order 123-45-6789 shipped');
    expect(r.text('the key-value store', 'text/plain')).toBe('the key-value store');
  });

  it('masks tokens in URL fragments and whole webhook URLs', () => {
    expect(r.url('https://app.example.test/cb#access_token=FAKEtokentokentoken&state=1')).not.toContain('FAKEtokentoken');
    expect(r.url('https://app.example.test/cb#access_token=FAKEtokentokentoken&state=1')).toContain('state=1');
    expect(r.url(['https://hooks.slack.com', 'services', 'T00000000', 'B00000000', 'FAKE' + 'X'.repeat(20)].join('/'))).toMatch(/^\[REDACTED:webhook-url:[0-9a-f]{8}\]$/);
  });
});

describe('redaction: idempotent on its own output', () => {
  it('leaves "Authorization: Bearer [REDACTED:…]" as it is on a second pass', () => {
    const once = r.text('authorization: Bearer FAKEtokenEXAMPLE123456', 'text/plain');
    expect(once).toMatch(/^authorization: Bearer \[REDACTED:/);
    expect(r.text(once, 'text/plain')).toBe(once);
    const steps = 'send the same request with 2 changes: authorization: Bearer [REDACTED:token:7d3d7a41] → Bearer [REDACTED:token:06addd11]';
    expect(r.text(steps, 'text/plain')).toBe(steps);
  });
});

describe('cloud keys', () => {
  it('masks an Azure storage account key in a connection string', () => {
    const key = `${'FAKEexampleKEY0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.slice(0, 86)}==`;
    const out = r.text(`DefaultEndpointsProtocol=https;AccountName=shop;AccountKey=${key};EndpointSuffix=core.windows.net`);
    expect(out).not.toContain(key);
    expect(out).toMatch(/AccountKey=\[REDACTED:azure-storage-key:[0-9a-f]{8}\];EndpointSuffix/);
  });
});
