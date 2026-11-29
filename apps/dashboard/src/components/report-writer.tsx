import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Bold, Code, Heading2, Heading3, History, Italic, Link2, List, ListOrdered, Quote, SquareCode, Table } from 'lucide-react';
import { type KeyboardEvent, type RefObject, useEffect, useMemo, useState } from 'react';
import { api, type FindingSnippets } from '../lib/api';
import { fmtTime } from '../lib/format';
import { continueList, type Edit, IMPACT_TEMPLATE, indent, insertBlock, lineDiff, link, moveSection, outline, prefixLines, TABLE_TEMPLATE, wrap } from '../lib/md-edit';
import { cn } from './ui';

/*
 * Writing tools for the report and submission editor: a toolbar with the
 * usual shortcuts, "/" commands that insert a finding's pieces, an outline
 * to jump to and move sections, and the saved versions to compare and
 * restore. The text stays Markdown, so Copy and Export work as before.
 */

type Apply = (e: Edit) => void;
export const current = (el: HTMLTextAreaElement | null): Edit => ({ text: el?.value ?? '', start: el?.selectionStart ?? 0, end: el?.selectionEnd ?? 0 });

const TOOLS: { label: string; keys?: string; icon: typeof Bold; run: (e: Edit) => Edit }[] = [
  { label: 'Bold', keys: '⌘B', icon: Bold, run: (e) => wrap(e, '**') },
  { label: 'Italic', keys: '⌘I', icon: Italic, run: (e) => wrap(e, '_') },
  { label: 'Inline code', keys: '⌘E', icon: Code, run: (e) => wrap(e, '`', 'code') },
  { label: 'Heading', icon: Heading2, run: (e) => prefixLines(e, 'h2') },
  { label: 'Subheading', icon: Heading3, run: (e) => prefixLines(e, 'h3') },
  { label: 'Bullet list', keys: '⌘⇧8', icon: List, run: (e) => prefixLines(e, 'bullet') },
  { label: 'Numbered list', keys: '⌘⇧7', icon: ListOrdered, run: (e) => prefixLines(e, 'number') },
  { label: 'Quote', icon: Quote, run: (e) => prefixLines(e, 'quote') },
  { label: 'Code block', icon: SquareCode, run: (e) => insertBlock(e, '```http\n\n```') },
  { label: 'Link', keys: '⌘K', icon: Link2, run: (e) => link(e) },
  { label: 'Table', icon: Table, run: (e) => insertBlock(e, TABLE_TEMPLATE) },
];

export function Toolbar({ area, apply }: { area: RefObject<HTMLTextAreaElement | null>; apply: Apply }) {
  return (
    <div role="toolbar" aria-label="Formatting" className="mt-2 flex flex-wrap items-center gap-0.5 rounded-t-lg border border-b-0 border-line bg-panel px-1 py-0.5">
      {TOOLS.map((t) => (
        <button key={t.label} type="button" aria-label={t.label} title={t.keys ? `${t.label} (${t.keys})` : t.label} onMouseDown={(ev) => ev.preventDefault()} onClick={() => apply(t.run(current(area.current)))} className="rounded p-1.5 text-dim hover:bg-raised hover:text-ink">
          <t.icon className="h-3.5 w-3.5" aria-hidden />
        </button>
      ))}
      <span className="ml-auto pr-1.5 text-[11px] text-faint">Type <kbd className="rounded border border-line px-1 font-mono">/</kbd> to insert a finding, steps, proof…</span>
    </div>
  );
}

/** Keyboard behaviour of the text area: shortcuts, lists that continue, Tab to indent. true when handled. */
export function handleKeys(ev: KeyboardEvent<HTMLTextAreaElement>, apply: Apply): boolean {
  const e = current(ev.currentTarget);
  const mod = ev.metaKey || ev.ctrlKey;
  let out: Edit | null = null;
  if (mod && !ev.shiftKey && ev.key.toLowerCase() === 'b') out = wrap(e, '**');
  else if (mod && !ev.shiftKey && ev.key.toLowerCase() === 'i') out = wrap(e, '_');
  else if (mod && !ev.shiftKey && ev.key.toLowerCase() === 'e') out = wrap(e, '`', 'code');
  else if (mod && !ev.shiftKey && ev.key.toLowerCase() === 'k') out = link(e);
  else if (mod && ev.shiftKey && (ev.key === '8' || ev.key === '*')) out = prefixLines(e, 'bullet');
  else if (mod && ev.shiftKey && (ev.key === '7' || ev.key === '&')) out = prefixLines(e, 'number');
  else if (ev.key === 'Enter' && !ev.shiftKey && !mod) out = continueList(e);
  else if (ev.key === 'Tab') out = indent(e, ev.shiftKey);
  if (!out) return false;
  ev.preventDefault();
  apply(out);
  return true;
}

/* ---------- "/" commands ---------- */

type FindingPiece = keyof Pick<FindingSnippets, 'section' | 'steps' | 'request' | 'differs' | 'fix' | 'cvss'>;
interface Command { id: string; label: string; hint: string; piece?: FindingPiece; block?: string }
const COMMANDS: Command[] = [
  { id: 'finding', label: 'Finding', hint: 'the whole section of a confirmed finding', piece: 'section' },
  { id: 'steps', label: 'Steps as captured', hint: 'numbered steps written from the requests', piece: 'steps' },
  { id: 'request', label: 'Request and response', hint: 'the baseline and proof, masked', piece: 'request' },
  { id: 'differs', label: 'What differs', hint: 'facts from comparing baseline and proof', piece: 'differs' },
  { id: 'fix', label: 'How to fix', hint: 'advice for the finding’s class', piece: 'fix' },
  { id: 'cvss', label: 'Severity and CVSS', hint: 'one line with the score', piece: 'cvss' },
  { id: 'impact', label: 'Impact', hint: 'who, what, which data, how many', block: IMPACT_TEMPLATE },
  { id: 'table', label: 'Table', hint: 'two columns to fill', block: TABLE_TEMPLATE },
  { id: 'code', label: 'Code block', hint: 'for a request or output', block: '```http\n\n```' },
  { id: 'divider', label: 'Divider', hint: 'a line between parts', block: '---' },
];

export interface SlashState { at: number; query: string }

/** The "/command" being typed at the cursor, if any: a slash at the start of a line or after a space. */
export function slashAt(e: Edit): SlashState | null {
  if (e.start !== e.end) return null;
  const before = e.text.slice(0, e.start);
  const m = /(^|\s)\/([a-z ]{0,24})$/i.exec(before);
  if (!m) return null;
  return { at: e.start - m[2]!.length - 1, query: m[2]!.toLowerCase() };
}

export function SlashMenu({ programId, findingId, slash, area, apply, onClose }: { programId: string; findingId: string | null; slash: SlashState; area: RefObject<HTMLTextAreaElement | null>; apply: Apply; onClose: () => void }) {
  const report = useQuery({ queryKey: ['program', programId, 'report'], queryFn: () => api.report(programId), enabled: !findingId });
  const [pick, setPick] = useState<Command | null>(null);
  const [cursor, setCursor] = useState(0);
  const findings = findingId ? [] : (report.data?.findings ?? []);
  const matches = COMMANDS.filter((c) => !slash.query || c.label.toLowerCase().includes(slash.query) || c.id.startsWith(slash.query));
  const options = pick ? findings.map((f) => ({ key: f.id, label: `${f.n}. ${f.title}`, hint: f.severity })) : matches.map((c) => ({ key: c.id, label: c.label, hint: c.hint }));
  useEffect(() => setCursor(0), [slash.query, pick]);

  const insert = async (c: Command, fid: string | null) => {
    const e = current(area.current);
    // The typed "/command" goes away; the block takes its place.
    const cleared: Edit = { text: e.text.slice(0, slash.at) + e.text.slice(e.start), start: slash.at, end: slash.at };
    let block = c.block ?? '';
    if (c.piece && fid) block = (await api.snippets(programId, fid))[c.piece] || '_(nothing recorded for this finding)_';
    apply(insertBlock(cleared, block));
    onClose();
  };
  const choose = (i: number) => {
    if (pick) {
      const f = findings[i];
      if (f) void insert(pick, f.id);
      return;
    }
    const c = matches[i];
    if (!c) return;
    if (!c.piece) void insert(c, null);
    else if (findingId) void insert(c, findingId);
    else setPick(c);
  };
  // Arrow keys, Enter and Esc reach the menu while the text area keeps the focus.
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const onKey = (ev: globalThis.KeyboardEvent) => {
      if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        ev.preventDefault();
        setCursor((c) => (options.length ? (c + (ev.key === 'ArrowDown' ? 1 : options.length - 1)) % options.length : 0));
      } else if (ev.key === 'Enter' && options.length) {
        ev.preventDefault();
        ev.stopImmediatePropagation();
        choose(cursor);
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        onClose();
      }
    };
    el.addEventListener('keydown', onKey, true);
    return () => el.removeEventListener('keydown', onKey, true);
  });
  return (
    <div role="listbox" aria-label="Insert" className="absolute left-3 z-10 mt-1 w-80 overflow-hidden rounded-lg border border-line bg-panel shadow-xl">
      <div className="border-b border-line px-2.5 py-1 text-[11px] text-faint">{pick ? `${pick.label}: which finding?` : 'Insert'}</div>
      {pick && findings.length === 0 && <p className="px-2.5 py-2 text-xs text-dim">No confirmed findings yet.</p>}
      {!pick && options.length === 0 && <p className="px-2.5 py-2 text-xs text-dim">No command matches “{slash.query}”.</p>}
      <ul className="max-h-72 overflow-auto">
        {options.map((o, i) => (
          <li key={o.key} role="option" aria-selected={i === cursor}>
            <button type="button" onMouseDown={(ev) => ev.preventDefault()} onClick={() => choose(i)} className={cn('block w-full px-2.5 py-1.5 text-left', i === cursor ? 'bg-accent/15' : 'hover:bg-raised')}>
              <span className="block text-sm text-ink">{o.label}</span>
              <span className="block text-[11px] text-faint">{o.hint}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---------- outline and history ---------- */

export function Outline({ text, area, setText }: { text: string; area: RefObject<HTMLTextAreaElement | null>; setText: (t: string) => void }) {
  const hs = useMemo(() => outline(text), [text]);
  if (!hs.length) return null;
  const jump = (at: number) => {
    const el = area.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(at, at);
    const line = text.slice(0, at).split('\n').length - 1;
    el.scrollTop = Math.max(0, line * 19.5 - 40);
  };
  return (
    <section className="mb-4" aria-label="Outline">
      <div className="eyebrow mb-1.5 !text-[10px]">Outline</div>
      <ul className="space-y-0.5 text-xs">
        {hs.map((h, i) => (
          <li key={`${i}-${h.at}`} className="group flex items-center gap-1" style={{ paddingLeft: `${(h.level - 1) * 10}px` }}>
            <button type="button" onClick={() => jump(h.at)} className={cn('min-w-0 flex-1 truncate text-left hover:text-accent', h.level <= 2 ? 'text-ink' : 'text-dim')}>{h.title || '(untitled)'}</button>
            {h.level >= 2 && (
              <span className="flex opacity-0 group-hover:opacity-100">
                <button type="button" aria-label={`Move ${h.title} up`} onClick={() => setText(moveSection(text, i, -1))} className="p-0.5 text-faint hover:text-ink"><ArrowUp className="h-3 w-3" /></button>
                <button type="button" aria-label={`Move ${h.title} down`} onClick={() => setText(moveSection(text, i, 1))} className="p-0.5 text-faint hover:text-ink"><ArrowDown className="h-3 w-3" /></button>
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Versions({ programId, draftKey, platform, text, onRestore }: { programId: string; draftKey: string; platform: string; text: string; onRestore: (title: string, body: string) => void }) {
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['program', programId, 'draft-versions', draftKey, platform], queryFn: () => api.draftVersions(programId, draftKey, platform), enabled: open });
  const v = q.data?.find((x) => x.id === sel);
  return (
    <section className="mb-4" aria-label="Versions">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-center gap-1.5 text-xs text-dim hover:text-ink"><History className="h-3.5 w-3.5" aria-hidden /> Earlier versions</button>
      {open && (
        <div className="mt-1.5 space-y-1.5">
          {q.data?.length === 0 && <p className="text-[11px] text-faint">None yet: each save keeps the one before.</p>}
          <ul className="space-y-0.5 text-xs">
            {q.data?.map((x) => (
              <li key={x.id}><button type="button" onClick={() => setSel(x.id === sel ? null : x.id)} className={cn('w-full rounded px-1.5 py-0.5 text-left', x.id === sel ? 'bg-accent/15 text-ink' : 'text-dim hover:bg-raised')}>{fmtTime(x.createdAt)} · {x.body.split(/\s+/).filter(Boolean).length} words</button></li>
            ))}
          </ul>
          {v && (
            <div>
              <div className="mb-1 flex items-center justify-between text-[11px] text-faint">Changes since then<button type="button" onClick={() => onRestore(v.title, v.body)} className="text-accent hover:underline">Restore this</button></div>
              <pre aria-label="Changes since this version" className="max-h-64 overflow-auto rounded border border-line bg-raised p-1.5 font-mono text-[10px] leading-4">
                {lineDiff(v.body, text).filter((d) => d.kind !== 'same').slice(0, 200).map((d, i) => <div key={i} className={d.kind === 'added' ? 'text-good' : 'text-bad'}>{d.kind === 'added' ? '+ ' : '− '}{d.text}</div>)}
              </pre>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
