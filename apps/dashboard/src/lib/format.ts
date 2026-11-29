export const fmtInt = (n: number) => new Intl.NumberFormat().format(n);
export const fmtBytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`;
export const fmtTime = (iso: string) => new Date(iso).toLocaleString();
export const fmtClock = (iso: string) => new Date(iso).toLocaleTimeString();
export const reasonLabel: Record<string, string> = {
  excluded: 'Excluded by a rule',
  'no-include-match': 'Not in any include rule',
  'kill-switch': 'Kill switch on',
  'authorization-expired': 'Authorization expired',
  'invalid-url': 'Invalid URL',
  'unsupported-scheme': 'Unsupported scheme',
  'lead-out-of-scope': 'Tool results outside scope',
};
