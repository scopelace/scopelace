import { useMutation } from '@tanstack/react-query';
import { Check, ClipboardCopy, ExternalLink, KeyRound, RotateCcw } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { openInApi } from '../lib/api';
import { KeepSessionValues, TestAccountsManager, useTestAccounts } from './test-accounts';
import { Button, cn, ErrorNote } from './ui';

/*
 * Edit a copy of a captured request before taking it to your proxy. Chips
 * point at the parts that usually decide access or value: IDs in the path,
 * query parameters, body fields such as id, owner, role or price, and masked
 * credentials. Clicking one selects it in the editor; you type the change.
 * Nothing is sent from ScopeLace: copy the result, or open it as a new tab in
 * Burp Repeater or Caido Replay, and press Send there yourself. Masked
 * sessions fill in from Caido's copy or your test accounts, or the request
 * opens as another of your test users.
 */

interface Part { label: string; why: string; start: number; end: number }

const BODY_KEYS = /"((?:[a-z_]*_)?id|[a-z]*Id|owner|user|account|tenant|org|role|roles|is_?admin|price|amount|total|discount|quantity|qty|balance|email|status|plan)"\s*:\s*("[^"]*"|-?\d+(?:\.\d+)?|true|false|null)/gi;

export function findParts(raw: string): Part[] {
  const out: Part[] = [];
  const first = raw.indexOf('\n');
  const line = first === -1 ? raw : raw.slice(0, first);
  const target = line.split(' ')[1] ?? '';
  const tStart = line.indexOf(target);
  const [path = '', query = ''] = target.split('?');
  for (const m of path.matchAll(/\/(\d{1,12}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{24})(?=\/|$)/gi)) {
    const s = tStart + m.index + 1;
    out.push({ label: `path ${m[1]}`, why: 'Object ID: another user\'s ID here tests object-level access', start: s, end: s + m[1]!.length });
  }
  let qOff = tStart + path.length + 1;
  for (const pair of query ? query.split('&') : []) {
    const eq = pair.indexOf('=');
    if (eq > 0) out.push({ label: `?${pair.slice(0, eq)}`, why: 'Query parameter value', start: qOff + eq + 1, end: qOff + pair.length });
    qOff += pair.length + 1;
  }
  for (const m of raw.matchAll(BODY_KEYS)) {
    const v = m[2]!;
    const s = m.index + m[0].length - v.length + (v.startsWith('"') ? 1 : 0);
    out.push({ label: `${m[1]}`, why: /price|amount|total|discount|quantity|qty|balance/i.test(m[1]!) ? 'A value the server should decide' : /role|admin|plan|status/i.test(m[1]!) ? 'A privilege or state the server should decide' : 'Whose object this is', start: s, end: s + v.length - (v.startsWith('"') ? 2 : 0) });
  }
  for (const m of raw.matchAll(/\[REDACTED:[a-z-]+:[0-9a-f]{8}\]/g)) {
    out.push({ label: 'credential', why: 'Masked before storage: put a real session of a test account here (or another account\'s)', start: m.index, end: m.index + m[0].length });
  }
  return out.slice(0, 20);
}

export function RequestEditor({ initial, programId, url, exchangeId }: { initial: string; programId?: string; url?: string; exchangeId?: string }) {
  const [text, setText] = useState(initial);
  const target = useMemo(() => {
    // The tab points at the scheme of the captured URL and the host in the edited Host header.
    try {
      const u = new URL(url ?? '');
      const hostHeader = /\nhost:\s*([^\n]+)/i.exec(`\n${text}`)?.[1]?.trim();
      return `${u.protocol}//${hostHeader || u.host}${text.split(' ', 2)[1] ?? '/'}`;
    } catch {
      return '';
    }
  }, [url, text]);
  const accounts = useTestAccounts(programId);
  const [manage, setManage] = useState(false);
  /** '' = as captured (masked values filled from Caido, then the starred account); an id = as that account. */
  const [as, setAs] = useState('');
  const canOpen = !!programId && !!target;
  const open = useMutation({ mutationFn: (tool: 'burp' | 'caido' | 'copy') => openInApi.open(programId!, tool, text, target, exchangeId, undefined, as || undefined) });
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    // With a program: the copy has the real values (for ZAP or anything you paste into).
    const out = canOpen ? ((await open.mutateAsync('copy')).raw ?? text) : text;
    await navigator.clipboard.writeText(out.replace(/\r?\n/g, '\r\n'));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const area = useRef<HTMLTextAreaElement>(null);
  const parts = useMemo(() => findParts(text), [text]);
  const masked = parts.filter((p) => p.label === 'credential').length;
  const select = (p: Part) => {
    const el = area.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(p.start, p.end);
  };
  const list = accounts.data ?? [];
  const r = open.data;
  const asName = list.find((a) => a.id === as)?.name;
  return (
    <div className="space-y-3">
      {programId && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-dim" id="re-session">Session</span>
          <div role="radiogroup" aria-labelledby="re-session" className="inline-flex flex-wrap rounded-md border border-line bg-base p-0.5">
            {[{ id: '', name: 'As captured' }, ...list].map((a) => (
              <button key={a.id || 'captured'} type="button" role="radio" aria-checked={as === a.id} onClick={() => setAs(a.id)} className={cn('rounded px-2.5 py-1 text-xs', as === a.id ? 'bg-raised font-medium text-ink shadow-sm' : 'text-dim hover:text-ink')}>
                {a.name}
              </button>
            ))}
          </div>
          <button type="button" onClick={() => setManage(!manage)} aria-expanded={manage} className="inline-flex items-center gap-1 text-xs text-accent hover:underline"><KeyRound className="h-3.5 w-3.5" aria-hidden /> {list.length ? 'Test accounts' : 'Add a test account'}</button>
          {masked > 0 && !as && <span className="text-[11px] text-faint">{masked} masked value{masked === 1 ? '' : 's'}: {list.some((a) => a.isDefault) || list.length === 1 ? 'filled when you open or copy' : 'filled from kept values or Caido, when available'}</span>}
        </div>
      )}
      {manage && programId && <TestAccountsManager programId={programId} onClose={() => setManage(false)} />}
      {programId && canOpen && <KeepSessionValues programId={programId} />}
      {parts.length > 0 && (
        <div className="flex flex-wrap gap-1.5" aria-label="Parts worth changing">
          {parts.map((p, i) => (
            <button key={`${p.label}-${i}`} type="button" title={p.why} onClick={() => select(p)} className={cn('rounded-md border px-2 py-0.5 font-mono text-[11px]', p.label === 'credential' ? 'border-accent/50 text-accent' : 'border-line text-dim hover:border-accent/50 hover:text-ink')}>
              {p.label}
            </button>
          ))}
        </div>
      )}
      <textarea ref={area} aria-label="Edited request" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} rows={Math.min(18, text.split('\n').length + 1)} className="w-full rounded-lg border border-line bg-base p-3 font-mono text-xs leading-relaxed text-ink" />
      <div className="flex flex-wrap items-center gap-2">
        {canOpen && (
          <>
            <Button tone="primary" onClick={() => open.mutate('caido')} disabled={open.isPending} title="Creates a new Replay tab in Caido; you press Send in Caido"><ExternalLink className="h-4 w-4" aria-hidden /> Open in Caido Replay</Button>
            <Button onClick={() => open.mutate('burp')} disabled={open.isPending} title="Opens a new Repeater tab through the ScopeLace Burp extension; you press Send in Burp"><ExternalLink className="h-4 w-4" aria-hidden /> Open in Burp Repeater</Button>
          </>
        )}
        <Button onClick={() => void copy()} disabled={open.isPending} title={canOpen ? 'Copies the request with the real values, for ZAP or anything you paste into' : 'Copies the request'}>
          {copied ? <Check className="h-4 w-4" aria-hidden /> : <ClipboardCopy className="h-4 w-4" aria-hidden />} {copied ? 'Copied' : 'Copy'}
        </Button>
        <Button onClick={() => setText(initial)} disabled={text === initial}><RotateCcw className="h-4 w-4" aria-hidden /> Reset</Button>
      </div>
      {r && r.tool !== 'copy' && (
        <p className="text-xs text-good" role="status">
          {r.tool === 'caido' ? `New Replay tab "${r.name}" in Caido` : `Queued for Burp Repeater (${r.waiting} waiting)`}
          {r.account ? `, as ${r.account}` : asName ? `, as ${asName}` : ''}. Press Send there.
          {(r.restored ?? 0) > 0 && ` ${r.restored} real value${r.restored === 1 ? '' : 's'} filled in.`}
        </p>
      )}
      {r && (r.stillMasked ?? 0) > 0 && (
        <p className="text-xs text-warn" role="status">
          {r.stillMasked} value{r.stillMasked === 1 ? '' : 's'} still masked.{' '}
          <button type="button" onClick={() => setManage(true)} className="underline">Add a test account</button> once and they fill in every time.
        </p>
      )}
      <ErrorNote error={open.error} />
      <p className="text-[11px] text-faint">ScopeLace never sends. Real values come from kept session values (unless switched off), Caido's own copy or your test accounts, only into the tab or your clipboard, and are never stored with the traffic. The answer comes back through the proxy sync and shows in Back from Proxy.</p>
    </div>
  );
}
