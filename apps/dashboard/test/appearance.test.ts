import { describe, expect, it } from 'vitest';
import { ACCENTS, contrast, readAppearance, variantsFor } from '../src/lib/appearance';

describe('appearance colours', () => {
  it('keeps every preset readable in both themes', () => {
    for (const a of Object.values(ACCENTS)) {
      expect(contrast(a.dark.accent, '#10141a')).toBeGreaterThanOrEqual(4.5);
      expect(contrast(a.light.accent, '#ffffff')).toBeGreaterThanOrEqual(4.5);
      expect(contrast(a.dark.accent, a.dark.on)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('adjusts any custom colour until text on it stays readable', () => {
    for (const c of ['#ff7a59', '#000000', '#ffffff', '#1a237e', '#ffff00']) {
      const v = variantsFor(c);
      expect(contrast(v.dark.accent, '#10141a')).toBeGreaterThanOrEqual(4.5);
      expect(contrast(v.light.accent, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('appearance additions', () => {
  it('reads the new choices, and moves removed accents back to the default', async () => {
    const { readAppearance, looksLikeStatus } = await import('../src/lib/appearance');
    localStorage.setItem('scopelace.appearance', JSON.stringify({ accent: 'rose', palette: 'cvd', scale: 'larger' }));
    expect(readAppearance()).toMatchObject({ accent: 'signal', palette: 'cvd', scale: 'larger' });
    localStorage.setItem('scopelace.appearance', JSON.stringify({ palette: 'neon', scale: 'huge' }));
    expect(readAppearance()).toMatchObject({ palette: 'standard', scale: 'normal' });
    expect(looksLikeStatus('#e5484d')).toBe('error');
    expect(looksLikeStatus('#f5a524')).toBe('warning');
    expect(looksLikeStatus('#30a46c')).toBe('success');
    expect(looksLikeStatus('#5b78ff')).toBeNull();
    expect(looksLikeStatus('#888888')).toBeNull();
  });

  it('offers three accents clear of the status colours; an old Mint or Cyan falls back to the default', () => {
    expect(Object.keys(ACCENTS)).toEqual(['signal', 'scope', 'violet']);
    for (const old of ['mint', 'cyan']) {
      localStorage.setItem('scopelace.appearance', JSON.stringify({ accent: old }));
      expect(readAppearance().accent).toBe('signal');
    }
    localStorage.removeItem('scopelace.appearance');
  });
});
