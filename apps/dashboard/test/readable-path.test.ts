import { describe, expect, it } from 'vitest';
import { readablePath } from '../src/lib/readable-path';

describe('readable paths', () => {
  it('starts a stored query at its name, as a template or as captured', () => {
    expect(readablePath('/api/operations/{hex}/Orders/stores/shopone')).toBe('…/Orders/stores/shopone');
    expect(readablePath(`/api/operations/${'0123456789abcdef'.repeat(4)}/FeatureFlag/stores/x?a=1`)).toBe('…/FeatureFlag/stores/x?a=1');
  });

  it('leaves other paths, and a hash at the end, as they are', () => {
    for (const p of ['/api/orders/1001', '/files/{hex}', `/files/${'a'.repeat(40)}`, '/', '/store/{id}']) expect(readablePath(p)).toBe(p);
  });
});
