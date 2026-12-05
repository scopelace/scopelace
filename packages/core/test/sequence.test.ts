import { describe, expect, it } from 'vitest';
import { sequenceMarkdown } from '../src/findings/sequence.ts';

const block = (role: 'baseline' | 'proof', identity: string | null, status: number) => ({ role, caption: null, identity, status, curl: '', request: 'GET https://api.shoplab.test/api/users/u-202 HTTP/1.1\nHost: api.shoplab.test', response: '' });

describe('proof sequence', () => {
  it('draws one line per captured request', () => {
    const text = sequenceMarkdown([block('baseline', 'Alice', 200), block('proof', null, 0)]).join('\n');
    expect(text).toContain('Alice (baseline)       --  GET /api/users/u-202  -->  200');
    expect(text).toContain('no named user (proof)  --  GET /api/users/u-202  -->  no response');
  });

  it('draws nothing without captured proof', () => {
    expect(sequenceMarkdown([])).toEqual([]);
  });
});
