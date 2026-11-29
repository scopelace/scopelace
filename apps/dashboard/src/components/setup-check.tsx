import { useMutation, useQuery } from '@tanstack/react-query';
import { CheckCircle2, CircleDashed, ClipboardCopy, ExternalLink, XCircle } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api';
import { issueUrl } from '../lib/project';
import { browserName } from './report-problem';
import { Button, cn, ErrorNote } from './ui';

/*
 * Setup check: what ScopeLace can check by itself, then the steps only the
 * person can confirm (Pass, Fail or N/A, with a note). "Copy setup report"
 * gives both, plus the system details, to paste into the project's Setup
 * report form. Ticks and notes stay in this browser; nothing is sent.
 */

type Mark = 'pass' | 'fail' | 'na';

const STEPS: { id: string; label: string; hint: string }[] = [
  { id: 'signin', label: 'Created the account and signed in', hint: 'Sign out and in once; a wrong password is refused.' },
  { id: 'lab', label: 'Loaded a lab, or made a program', hint: 'Welcome → Load next to TeamBoard, or a scope of your own.' },
  { id: 'capture', label: 'Traffic arrived', hint: 'From your proxy (Caido, Burp, ZAP), the browser extension, or a HAR file on Import.' },
  { id: 'tool', label: 'A tool result in the drop folder was read', hint: 'Capture → Tool readers gives the command; the file moves to done/.' },
  { id: 'browsers', label: 'Every browser you use works', hint: 'Open it in each one; write which in the note.' },
  { id: 'model', label: 'The local model answered (optional)', hint: 'Rules & tools → AI models → Triage an endpoint.' },
  { id: 'notify', label: 'A test notification appeared (optional)', hint: 'Settings → Notification delivery → Show a test notification.' },
  { id: 'report', label: 'A report exported', hint: 'Report → Export… → HTML or Markdown.' },
];

const KEY = 'scopelace.setup-check';
const load = (): Record<string, { mark?: Mark | undefined; note?: string }> => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, { mark?: Mark | undefined; note?: string }>;
  } catch {
    return {};
  }
};

export function SetupCheck() {
  const checks = useQuery({ queryKey: ['system', 'checks'], queryFn: api.systemChecks });
  const [marks, setMarks] = useState(load);
  const set = (id: string, patch: { mark?: Mark | undefined; note?: string }) => {
    const next = { ...marks, [id]: { ...marks[id], ...patch } };
    setMarks(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // Storage blocked: the ticks last for this page.
    }
  };
  const copy = useMutation({
    mutationFn: async () => {
      const { text } = await api.systemDetails();
      const auto = (checks.data?.checks ?? []).map((c) => `- ${c.ok === true ? 'PASS' : c.ok === false ? 'FAIL' : 'N/A '} ${c.label}: ${c.detail}`);
      const manual = STEPS.map((s) => { const m = marks[s.id]; return `- ${(m?.mark ?? 'not done').toUpperCase()} ${s.label}${m?.note ? `: ${m.note}` : ''}`; });
      const full = ['ScopeLace setup report', '', 'Checked by ScopeLace:', ...auto, '', 'Checked by me:', ...manual, '', `Browser: ${browserName(navigator.userAgent)}`, '', text].join('\n');
      let copied = true;
      try { await navigator.clipboard.writeText(full); } catch { copied = false; }
      return { full, copied };
    },
  });
  const form = issueUrl('setup.yml');
  const icon = (ok: boolean | null) => (ok === true ? <CheckCircle2 className="h-4 w-4 text-good" aria-label="passes" /> : ok === false ? <XCircle className="h-4 w-4 text-bad" aria-label="fails" /> : <CircleDashed className="h-4 w-4 text-faint" aria-label="does not apply yet" />);

  return (
    <div className="space-y-4 text-sm">
      <section aria-label="Checked by ScopeLace">
        <div className="eyebrow mb-1.5">Checked by ScopeLace</div>
        <ul className="space-y-1.5">
          {(checks.data?.checks ?? []).map((c) => (
            <li key={c.id} className="flex items-start gap-2">{icon(c.ok)}<span><span className="text-ink">{c.label}</span> <span className="text-xs text-dim">· {c.detail}</span></span></li>
          ))}
        </ul>
        <ErrorNote error={checks.error} />
      </section>
      <section aria-label="Checked by you">
        <div className="eyebrow mb-1.5">Checked by you</div>
        <ul className="divide-y divide-line">
          {STEPS.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <span className="min-w-0 flex-1"><span className="text-ink">{s.label}</span><span className="block text-xs text-faint">{s.hint}</span></span>
              <span className="inline-flex gap-1" role="group" aria-label={`Result of ${s.label}`}>
                {(['pass', 'fail', 'na'] as const).map((m) => (
                  <button key={m} type="button" aria-pressed={marks[s.id]?.mark === m} onClick={() => set(s.id, { mark: marks[s.id]?.mark === m ? undefined : m })} className={cn('rounded-md border px-2 py-0.5 text-xs', marks[s.id]?.mark === m ? (m === 'pass' ? 'border-good bg-good/10 text-good' : m === 'fail' ? 'border-bad bg-bad/10 text-bad' : 'border-line-hot bg-raised text-ink') : 'border-line text-dim hover:text-ink')}>{m === 'na' ? 'N/A' : m === 'pass' ? 'Pass' : 'Fail'}</button>
                ))}
              </span>
              <input aria-label={`Note for ${s.label}`} value={marks[s.id]?.note ?? ''} onChange={(e) => set(s.id, { note: e.target.value.slice(0, 300) })} placeholder="What happened (optional)" className="w-full rounded-md border border-line bg-raised px-2 py-1 text-xs text-ink outline-none focus:border-accent sm:w-64" />
            </li>
          ))}
        </ul>
      </section>
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => copy.mutate()} disabled={copy.isPending}><ClipboardCopy className="h-4 w-4" aria-hidden /> Copy setup report</Button>
        {form ? <a href={form} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-accent hover:underline">Open the Setup report form <ExternalLink className="h-3 w-3" aria-hidden /></a> : <span className="text-xs text-faint">Paste it into a Setup report on the project&apos;s GitHub Issues page.</span>}
        {copy.data && <span role="status" className="text-xs text-good">{copy.data.copied ? 'Copied. Read it before you paste it.' : 'Copy was refused here: select the text below and copy it.'}</span>}
      </div>
      <ErrorNote error={copy.error} />
      {copy.data && <pre aria-label="Setup report" className="max-h-72 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-raised/50 p-2 font-mono text-[11px] text-ink">{copy.data.full}</pre>}
    </div>
  );
}
