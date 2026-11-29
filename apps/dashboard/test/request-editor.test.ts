import { describe, expect, it } from 'vitest';
import { findParts } from '../src/components/request-editor';

describe('request editor parts', () => {
  it('points at path IDs, query values, deciding body fields and masked credentials', () => {
    const raw = 'PATCH /api/orders/1001?expand=items HTTP/1.1\nHost: api.lab.test\nAuthorization: Bearer [REDACTED:jwt:ab12cd34]\n\n{"user_id": 7, "role": "member", "price": 12.5, "note": "x"}';
    const parts = findParts(raw);
    const at = (label: string) => { const p = parts.find((x) => x.label === label)!; return raw.slice(p.start, p.end); };
    expect(parts.map((p) => p.label)).toEqual(['path 1001', '?expand', 'user_id', 'role', 'price', 'credential']);
    expect(at('path 1001')).toBe('1001');
    expect(at('?expand')).toBe('items');
    expect(at('user_id')).toBe('7');
    expect(at('role')).toBe('member');
    expect(at('price')).toBe('12.5');
    expect(at('credential')).toBe('[REDACTED:jwt:ab12cd34]');
  });
});
