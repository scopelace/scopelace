/* How a stored request's origin and times read on screen. */

const SOURCE_LABELS: Record<string, string> = {
  har: 'HAR file',
  'burp-xml': 'Burp XML file',
  caido: 'Caido sync',
  'caido-send': 'Sent from Caido',
  'burp-send': 'Sent from Burp',
  'zap-send': 'Sent from ZAP',
  browser: 'Browser extension',
  burp: 'Burp extension',
  'burp-repeater': 'Burp Repeater',
  zap: 'ZAP',
  'zap-manual': 'ZAP manual request',
};

export const sourceLabel = (source: string) => SOURCE_LABELS[source] ?? source;

export const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * A date box value (yyyy-mm-dd, this computer's time zone) as an instant:
 * the start of that day, or with `after` the start of the next one.
 */
export function dayBound(day: string, after = false): string | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return undefined;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + (after ? 1 : 0));
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}
