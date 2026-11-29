import { useMutation } from '@tanstack/react-query';
import { ClipboardCopy, ExternalLink } from 'lucide-react';
import { api } from '../lib/api';
import { issueUrl } from '../lib/project';
import { Button, ErrorNote } from './ui';

/*
 * Report a problem: copies the details a bug report needs (version, system,
 * browser, background services, the last server errors with addresses and
 * tokens removed) and points at the right GitHub form. Never traffic, hosts,
 * program names or anything typed into the app.
 */

/** The browser by name and version, from what it says about itself. */
export function browserName(ua: string): string {
  const pick = (re: RegExp, name: string) => { const m = re.exec(ua); return m ? `${name} ${m[1]}` : null; };
  return pick(/Edg\/([\d.]+)/, 'Edge')
    ?? pick(/OPR\/([\d.]+)/, 'Opera')
    ?? pick(/Firefox\/([\d.]+)/, 'Firefox')
    ?? pick(/Chrome\/([\d.]+)/, 'Chrome')
    ?? pick(/Version\/([\d.]+).*Safari/, 'Safari')
    ?? 'unknown browser';
}

export function ReportProblem() {
  const copy = useMutation({
    mutationFn: async () => {
      const { text } = await api.systemDetails();
      const theme = document.documentElement.dataset.theme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
      const full = `${text}\nBrowser: ${browserName(navigator.userAgent)}, window ${innerWidth}×${innerHeight}, zoom ${Math.round(devicePixelRatio * 100)}%, ${theme} theme`;
      let copied = true;
      try { await navigator.clipboard.writeText(full); } catch { copied = false; }
      return { full, copied };
    },
  });
  const bug = issueUrl('bug.yml');
  const install = issueUrl('install.yml');
  return (
    <div className="space-y-2 text-sm">
      <ol className="ml-4 list-decimal space-y-0.5 text-dim">
        <li>Press <b className="text-ink">Copy system details</b>: version, system, browser, background services and the last server errors, with addresses and tokens removed.</li>
        <li>Open a {bug ? <a href={bug} target="_blank" rel="noreferrer" className="text-accent hover:underline">bug report</a> : <b className="text-ink">Bug report</b>} on the project&apos;s GitHub Issues page (or {install ? <a href={install} target="_blank" rel="noreferrer" className="text-accent hover:underline">Installation problem</a> : <b className="text-ink">Installation problem</b>} when it will not install or start) and paste them.</li>
        <li>Say what you did, what you expected and what happened, on a lab if you can. Never paste real traffic, hosts, tokens or screenshots of a real target.</li>
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => copy.mutate()} disabled={copy.isPending}><ClipboardCopy className="h-4 w-4" aria-hidden /> Copy system details</Button>
        {bug && <a href={bug} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-accent hover:underline">Open a bug report <ExternalLink className="h-3 w-3" aria-hidden /></a>}
        {copy.data && <span role="status" className="text-xs text-good">{copy.data.copied ? 'Copied. Check it below before you paste it.' : 'Copy was refused here: select the text below and copy it.'}</span>}
      </div>
      <ErrorNote error={copy.error} />
      {copy.data && <pre aria-label="System details" className="max-h-72 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-raised/50 p-2 font-mono text-[11px] text-ink">{copy.data.full}</pre>}
    </div>
  );
}
