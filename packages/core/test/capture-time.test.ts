import { describe, expect, it } from 'vitest';
import { captureTime, hasVerifiedTime } from '../src/traffic/capture-time.ts';

const at = new Date('2026-03-29T00:30:00.000Z');

describe('capture time', () => {
  it('is the stored time for sources that record it', () => {
    for (const s of ['har', 'burp-xml', 'caido', 'browser', 'burp', 'burp-repeater', 'zap-manual']) expect(captureTime(s, 'x.har', at)).toEqual(at);
  });

  it('is unavailable for readers that may fill in the import moment', () => {
    for (const s of ['nuclei', 'ffuf', 'k6', 'burp-issues', 'custom:mine', 'curl']) expect(captureTime(s, 'x', at)).toBeNull();
  });

  it('is unavailable when the file had no time', () => {
    expect(captureTime('burp-xml', 'items.xml', new Date(0))).toBeNull();
  });

  it('tells the ZAP live sync from a ZAP report file', () => {
    expect(hasVerifiedTime('zap', 'zap http://127.0.0.1:8080')).toBe(true);
    expect(hasVerifiedTime('zap', 'zap-2026-12-05T10-11-12-345Z.har')).toBe(true);
    expect(hasVerifiedTime('zap', 'zap-report.json')).toBe(false);
  });
});
