/*
 * Which stored request times are real capture times. A stored request always
 * carries a time, but several readers fill in the import moment when a result
 * file has none. Only the sources below record when the request was seen, so
 * only they are shown and filtered as "captured". Everything else is reported
 * as unavailable rather than passed off as a capture time.
 */

/** Sources whose entries carry the time the recording tool saw the request. */
export const VERIFIED_TIME_SOURCES = ['har', 'burp-xml', 'caido', 'browser', 'burp', 'burp-repeater', 'caido-send', 'burp-send', 'zap-send', 'zap-manual'] as const;

/**
 * "zap" names both the live sync (real message times) and the ZAP report
 * reader (no per-request time); the file name tells them apart.
 */
const ZAP_LIVE_FILE = /^zap(?: https?:\/\/|-\d{4}-\d{2}-\d{2}T[\d-]+Z\.har$)/;

export function hasVerifiedTime(source: string, fileName: string): boolean {
  if (source === 'zap') return ZAP_LIVE_FILE.test(fileName);
  return (VERIFIED_TIME_SOURCES as readonly string[]).includes(source);
}

/** The capture time, or null when it is not known. Readers store the epoch for "the file had none". */
export function captureTime(source: string, fileName: string, stored: Date): Date | null {
  return hasVerifiedTime(source, fileName) && stored.getTime() > 0 ? stored : null;
}
