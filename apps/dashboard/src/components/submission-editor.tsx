import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, ClipboardCopy, Download, RotateCcw, Save, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { fmtTime } from '../lib/format';
import { MarkdownView } from './markdown-view';
import { current, handleKeys, Outline, SlashMenu, type SlashState, slashAt, Toolbar, Versions } from './report-writer';
import type { Edit } from '../lib/md-edit';
import { Button, cn, ErrorNote } from './ui';

export const SUBMISSION_PLATFORMS = [
  { id: 'hackerone', label: 'HackerOne' },
  { id: 'bugcrowd', label: 'Bugcrowd' },
  { id: 'intigriti', label: 'Intigriti' },
  { id: 'yeswehack', label: 'YesWeHack' },
  { id: 'generic', label: 'Generic / email' },
  { id: 'github', label: 'GitHub / GitLab issue' },
  { id: 'jira', label: 'Jira ticket' },
];

function CopyChip({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={() => void navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1200); })}
      className="inline-flex shrink-0 items-center gap-1 rounded border border-line px-1.5 py-0.5 text-[11px] text-dim hover:border-accent hover:text-ink"
      aria-label={`Copy ${label}`}
    >
      {done ? <Check className="h-3 w-3 text-good" aria-hidden /> : <ClipboardCopy className="h-3 w-3" aria-hidden />}
      {done ? 'Copied' : 'Copy'}
    </button>
  );
}

/**
 * Write a submission (or the whole report) in ScopeLace: pick the platform,
 * edit the text with a live preview, copy the form fields one by one, and
 * see what to fix before sending. Edits are saved per platform and stay
 * redacted; Reset brings the generated text back.
 */
export function SubmissionEditor({ programId, draftKey, onClose, defaultPlatform = 'hackerone' }: { programId: string; draftKey: string; onClose: () => void; defaultPlatform?: string }) {
  const qc = useQueryClient();
  const isReport = draftKey === 'report';
  const [platform, setPlatform] = useState(isReport ? 'report' : defaultPlatform);
  const q = useQuery({ queryKey: ['program', programId, 'draft', draftKey, platform], queryFn: () => api.draft(programId, draftKey, platform) });
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [view, setView] = useState<'split' | 'edit' | 'preview'>('split');
  const area = useRef<HTMLTextAreaElement>(null);
  const [slash, setSlash] = useState<SlashState | null>(null);
  // Every edit tool hands back the new text and selection; the cursor lands where it belongs.
  const apply = (e: Edit) => {
    setBody(e.text);
    requestAnimationFrame(() => {
      const el = area.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(e.start, e.end);
    });
  };
  const loadedFor = useRef('');
  useEffect(() => {
    const id = `${draftKey}:${platform}:${q.data?.updatedAt ?? 'gen'}`;
    if (q.data && loadedFor.current !== id) {
      loadedFor.current = id;
      setTitle(q.data.title);
      setBody(q.data.body);
    }
  }, [q.data, draftKey, platform]);
  const dirty = Boolean(q.data) && (title !== q.data!.title || body !== q.data!.body);
  const done = (d: Awaited<ReturnType<typeof api.draft>>) => {
    qc.setQueryData(['program', programId, 'draft', draftKey, platform], d);
    loadedFor.current = '';
  };
  const save = useMutation({ mutationFn: () => api.saveDraft(programId, draftKey, platform, title, body), onSuccess: done });
  // Autosave a moment after you stop typing; ⌘S saves at once.
  const [autoSaved, setAutoSaved] = useState<string | null>(null);
  useEffect(() => {
    if (!dirty || save.isPending) return;
    const t = setTimeout(() => save.mutate(undefined, { onSuccess: () => setAutoSaved(new Date().toISOString()) }), 2500);
    return () => clearTimeout(t);
  }, [title, body, dirty]);
  const reset = useMutation({ mutationFn: () => api.resetDraft(programId, draftKey, platform), onSuccess: done });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        if (dirty) save.mutate();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const download = () => {
    const blob = new Blob([`# ${title}\n\n${body.replace(/^# .*\n+/, '')}`], { type: 'text/markdown' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${programId}-${isReport ? 'report' : `${platform}-submission`}.md`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const d = q.data;
  const blocking = d?.checks.filter((c) => c.level === 'block') ?? [];

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-base/95 backdrop-blur-sm print:hidden" role="dialog" aria-label={isReport ? 'Edit the report' : 'Write the submission'}>
      <header className="flex flex-wrap items-center gap-2 border-b border-line bg-panel px-4 py-2.5">
        <span className="eyebrow">{isReport ? 'Report' : 'Submission'}</span>
        {!isReport && (
          <div className="flex flex-wrap gap-1" role="tablist" aria-label="Platform">
            {SUBMISSION_PLATFORMS.map((p) => (
              <button key={p.id} type="button" role="tab" aria-selected={platform === p.id} disabled={dirty} title={dirty ? 'Save or reset first' : undefined} onClick={() => setPlatform(p.id)} className={cn('rounded-md border px-2.5 py-1 text-xs disabled:opacity-50', platform === p.id ? 'border-accent/60 bg-accent/10 text-ink' : 'border-line text-dim hover:text-ink')}>
                {p.label}
              </button>
            ))}
          </div>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <div className="flex rounded-md border border-line p-0.5 text-xs" role="group" aria-label="Layout">
            {(['edit', 'split', 'preview'] as const).map((v) => (
              <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={cn('rounded px-2 py-0.5 capitalize', view === v ? 'bg-raised text-ink' : 'text-dim')}>{v}</button>
            ))}
          </div>
          <span className="text-xs text-faint" aria-live="polite">{d?.edited ? `Edited ${d.updatedAt ? fmtTime(d.updatedAt) : ''}` : 'Generated'}{dirty ? ' · saving soon' : autoSaved ? ' · saved automatically' : ''}</span>
          <Button disabled={!d?.edited || reset.isPending} onClick={() => reset.mutate()} title="Bring back the generated text"><RotateCcw className="h-4 w-4" aria-hidden /> Reset</Button>
          <Button tone="primary" disabled={!dirty || save.isPending} onClick={() => save.mutate()} title="⌘/Ctrl + S"><Save className="h-4 w-4" aria-hidden /> Save</Button>
          <button type="button" onClick={onClose} className="ml-1 rounded p-1 text-dim hover:text-ink" aria-label="Close the editor"><X className="h-5 w-5" /></button>
        </div>
      </header>
      <ErrorNote error={q.error ?? save.error ?? reset.error} />
      <div className="grid min-h-0 flex-1 gap-0 lg:grid-cols-[1fr_20rem]">
        <div className={cn('grid min-h-0', view === 'split' && 'md:grid-cols-2')}>
          {view !== 'preview' && (
            <div className="flex min-h-0 flex-col border-r border-line p-3">
              <label className="text-xs text-dim">Title
                <input aria-label="Submission title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} className="mt-1 w-full rounded-lg border border-line bg-raised px-2.5 py-1.5 text-sm text-ink outline-none focus:border-accent" />
              </label>
              <Toolbar area={area} apply={apply} />
              <div className="relative flex min-h-0 flex-1 flex-col">
                <textarea
                  ref={area}
                  aria-label="Submission text"
                  value={body}
                  onChange={(e) => {
                    setBody(e.target.value);
                    setSlash(slashAt(current(e.target)));
                  }}
                  onKeyDown={(e) => {
                    if (!slash) handleKeys(e, apply);
                  }}
                  onClick={(e) => setSlash(slashAt(current(e.currentTarget)))}
                  onBlur={() => setTimeout(() => setSlash(null), 150)}
                  spellCheck
                  className="min-h-0 flex-1 resize-none rounded-b-lg border border-line bg-raised p-3 font-mono text-xs leading-relaxed text-ink outline-none focus:border-accent"
                />
                {slash && <div className="absolute top-2 right-0 left-0"><SlashMenu programId={programId} findingId={isReport ? null : draftKey} slash={slash} area={area} apply={apply} onClose={() => setSlash(null)} /></div>}
              </div>
              <div className="mt-1 flex justify-between text-[11px] text-faint"><span>Markdown. Secrets you type are masked when saved.</span><span>{body.split(/\s+/).filter(Boolean).length} words · {body.length} characters</span></div>
            </div>
          )}
          {view !== 'edit' && (
            <div className="min-h-0 overflow-auto p-4" aria-label="Preview">
              <div className="mb-2 text-lg font-semibold text-ink">{title}</div>
              <MarkdownView text={body} />
            </div>
          )}
        </div>
        <aside className="min-h-0 overflow-auto border-l border-line bg-panel p-3 text-sm" aria-label="Before sending">
          <Outline text={body} area={area} setText={setBody} />
          <Versions programId={programId} draftKey={draftKey} platform={isReport ? 'report' : platform} text={body} onRestore={(t, b) => { setTitle(t); setBody(b); }} />
          {d && d.fields.length > 0 && (
            <section className="mb-4">
              <div className="eyebrow mb-1.5 !text-[10px]">Form fields</div>
              <ul className="space-y-1.5">
                {d.fields.map((f) => (
                  <li key={f.label} className="rounded border border-line p-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-dim">{f.label}<CopyChip text={f.label === 'Title' ? title : f.value} label={f.label} /></div>
                    <div className="mt-0.5 break-all font-mono text-xs text-ink">{f.label === 'Title' ? title : f.value}</div>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section className="mb-4">
            <div className="eyebrow mb-1.5 !text-[10px]">Before you send</div>
            {d && d.checks.length === 0 && <p className="flex items-center gap-1.5 text-xs text-good"><Check className="h-3.5 w-3.5" aria-hidden /> Nothing to fix.</p>}
            <ul className="space-y-1.5">
              {d?.checks.map((c) => (
                <li key={c.text} className={cn('flex gap-1.5 text-xs', c.level === 'block' ? 'text-bad' : 'text-warn')}><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />{c.text}</li>
              ))}
            </ul>
            {dirty && <p className="mt-1.5 text-[11px] text-faint">Checks update when you save.</p>}
          </section>
          <section className="space-y-1.5">
            <div className="eyebrow !text-[10px]">Take it out</div>
            <div className="flex flex-wrap gap-1.5">
              <CopyChip text={body} label="the text" />
              <span className="self-center text-[11px] text-dim">the text, to paste into the form</span>
            </div>
            <Button onClick={download}><Download className="h-4 w-4" aria-hidden /> Download .md</Button>
            {blocking.length > 0 && <p className="text-[11px] text-bad">{blocking.length} thing{blocking.length === 1 ? '' : 's'} to fix before sending.</p>}
          </section>
        </aside>
      </div>
    </div>
  );
}
