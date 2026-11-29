import { useQuery } from '@tanstack/react-query';
import { Search, Target } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { investigateApi, type IdInvestigation, type Identity, type InvEp, type UserInvestigation } from '../lib/api';
import { TOKEN_KIND } from './token-flow';

/*
 * Investigate one subject, drawn in fixed columns: a test user as a circle
 * holding their tokens, the endpoints each token reached, and the object IDs
 * those endpoints answered for, with anyone else who got the same object.
 * Or one object ID: every user who asked for it and what came back. No
 * physics and at most a few dozen items, so nothing moves and it stays
 * readable; a shared object is a lead to check by hand.
 */

export type Subject = { kind: 'user'; id: string } | { kind: 'id'; value: string };

const W = 1000;
const ROW = 40;
const METHOD_COLOR: Record<string, string> = { GET: 'var(--color-info)', POST: 'var(--color-warn)', PUT: 'var(--color-violet)', PATCH: 'var(--color-violet)', DELETE: 'var(--color-bad)' };
const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const curve = (x1: number, y1: number, x2: number, y2: number) => `M${x1},${y1} C${(x1 + x2) / 2},${y1} ${(x1 + x2) / 2},${y2} ${x2},${y2}`;

export function InvestigateView({ programId, identities, subject, setSubject, onEndpoint }: {
  programId: string;
  identities: Identity[];
  subject: Subject | null;
  setSubject: (s: Subject | null) => void;
  onEndpoint: (id: string) => void;
}) {
  const current: Subject | null = subject ?? (identities[0] ? { kind: 'user', id: identities[0].id } : null);
  const q = useQuery({
    queryKey: ['program', programId, 'investigate', current],
    queryFn: () => (current!.kind === 'user' ? investigateApi.user(programId, current!.id) : investigateApi.id(programId, current!.value)),
    enabled: Boolean(current),
  });
  const [idDraft, setIdDraft] = useState('');
  const [hover, setHover] = useState<string | null>(null);
  // A new subject starts with nothing highlighted.
  const go = (s: Subject | null) => { setHover(null); setSubject(s); };
  const shared = q.data?.mode === 'user' ? q.data.objects.filter((o) => o.others.length > 0).map((o) => o.value) : [];

  return (
    <section aria-label="Investigate" className="mb-5">
      <header className="mb-2 flex flex-wrap items-baseline gap-2">
        <Target className="h-4 w-4 self-center text-accent" aria-hidden />
        <h2 className="text-sm font-semibold text-ink">Investigate</h2>
        <span className="text-xs text-dim">One test user or one object ID and what hangs off it. Click an ID to follow it, a user to switch, an endpoint to put it in the middle below.</span>
      </header>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs" role="toolbar" aria-label="What to investigate">
        <label className="flex items-center gap-2 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-dim">
          Test user
          <select aria-label="Test user to investigate" value={current?.kind === 'user' ? current.id : ''} onChange={(e) => e.target.value && go({ kind: 'user', id: e.target.value })} className="bg-transparent text-ink outline-none">
            <option value="">—</option>
            {identities.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
          </select>
        </label>
        <form
          className="flex items-center gap-2 rounded-lg border border-line bg-panel px-2.5 py-1.5 text-dim focus-within:border-accent/60"
          onSubmit={(e) => { e.preventDefault(); if (idDraft.trim().length >= 3) go({ kind: 'id', value: idDraft.trim() }); }}
        >
          <Search className="h-3.5 w-3.5" aria-hidden />
          <input aria-label="Object ID to investigate" list="inv-shared" value={idDraft} onChange={(e) => setIdDraft(e.target.value)} placeholder="or an object ID, e.g. 1001" className="w-44 bg-transparent font-mono text-ink outline-none placeholder:text-faint" />
          <datalist id="inv-shared">{shared.map((v) => <option key={v} value={v} />)}</datalist>
        </form>
        {current?.kind === 'id' && <span className="rounded-md border border-accent/50 bg-accent/10 px-2 py-1 font-mono text-ink">ID {current.value}</span>}
      </div>
      {identities.length === 0 && !subject && <p className="rounded-lg border border-dashed border-line px-3 py-3 text-xs text-dim">Name your test users on the Access Matrix to investigate one, or type an object ID.</p>}
      {q.error && <p className="text-xs text-bad">{(q.error as Error).message}</p>}
      {q.data && (
        <div className="overflow-x-auto rounded-xl border border-line bg-panel">
          <div className="min-w-[760px]">
            {q.data.mode === 'user'
              ? <UserGraph inv={q.data} hover={hover} setHover={setHover} onEndpoint={onEndpoint} setSubject={go} />
              : <IdGraph inv={q.data} hover={hover} setHover={setHover} onEndpoint={onEndpoint} setSubject={go} />}
          </div>
        </div>
      )}
    </section>
  );
}

type GraphProps<T> = { inv: T; hover: string | null; setHover: (h: string | null) => void; onEndpoint: (id: string) => void; setSubject: (s: Subject) => void };

/** A node that is also a button, by keyboard too. */
function Hit({ label, onClick, onHover, children }: { label: string; onClick: () => void; onHover: (on: boolean) => void; children: ReactNode }) {
  return (
    <g
      role="button"
      tabIndex={0}
      aria-label={label}
      className="cursor-pointer outline-none [&:focus-visible>*:first-child]:stroke-accent"
      onClick={onClick}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } }}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}
      onFocus={() => onHover(true)}
      onBlur={() => onHover(false)}
    >
      {children}
    </g>
  );
}

function EndpointNode({ e, x, y, dim, onClick, onHover }: { e: InvEp; x: number; y: number; dim: boolean; onClick: () => void; onHover: (on: boolean) => void }) {
  return (
    <Hit label={`Endpoint ${e.method} ${e.pathTemplate}`} onClick={onClick} onHover={onHover}>
      <rect x={x} y={y - 13} width={270} height={26} rx={6} fill="var(--color-raised)" stroke="var(--color-line)" opacity={dim ? 0.35 : 1} />
      <text x={x + 8} y={y + 4} fontSize={10} fontFamily="var(--font-mono, monospace)" fontWeight={600} fill={METHOD_COLOR[e.method] ?? 'var(--color-dim)'} opacity={dim ? 0.35 : 1}>{e.method}</text>
      <text x={x + 56} y={y + 4} fontSize={11} fontFamily="var(--font-mono, monospace)" fill="var(--color-ink)" opacity={dim ? 0.35 : 1}>{short(e.pathTemplate, 30)}<title>{`${e.method} ${e.host}${e.pathTemplate}`}</title></text>
    </Hit>
  );
}

function UserGraph({ inv, hover, setHover, onEndpoint, setSubject }: GraphProps<UserInvestigation>) {
  // Unique endpoints, in token order, and which tokens reach each.
  const eps: InvEp[] = [];
  const seen = new Set<string>();
  for (const t of inv.tokens) for (const e of t.endpoints) if (!seen.has(e.endpoint.id)) { seen.add(e.endpoint.id); eps.push(e.endpoint); }
  const rows = Math.max(eps.length, inv.objects.length, inv.tokens.length * 2, 6);
  const H = rows * ROW + 60;
  const cy = H / 2;
  const r = Math.min(H / 2 - 20, Math.max(80, 36 + inv.tokens.length * 30));
  const cx = 150;
  const tokenY = (i: number) => cy - ((inv.tokens.length - 1) * 54) / 2 + i * 54;
  const epTop = (H - eps.length * ROW) / 2 + ROW / 2;
  const epY = new Map(eps.map((e, i) => [e.id, epTop + i * ROW]));
  const objTop = (H - inv.objects.length * ROW) / 2 + ROW / 2;
  const EX = 360;
  const OX = 760;
  // What the pointer is on lights its own links; everything else fades.
  const lit = (keys: string[]) => !hover || keys.includes(hover);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="group" aria-label={`${inv.center.label}: ${inv.tokens.length} tokens, ${eps.length} endpoints, ${inv.objects.length} object IDs`}>
      {inv.tokens.map((t, i) => t.endpoints.map((e) => (
        <path key={`${t.fingerprint}-${e.endpoint.id}`} d={curve(cx + 14, tokenY(i), EX, epY.get(e.endpoint.id)!)} fill="none" stroke={e.ok === 0 && e.denied > 0 ? 'var(--color-bad)' : inv.center.color} strokeWidth={Math.min(3, 1 + Math.log2(e.requests))} strokeDasharray={e.ok === 0 && e.denied > 0 ? '5 4' : undefined} opacity={lit([`t:${t.fingerprint}`, `e:${e.endpoint.id}`]) ? 0.7 : 0.08} />
      )))}
      {inv.objects.map((o, i) => o.endpoints.map((id) => (
        <path key={`${o.value}-${id}`} d={curve(EX + 270, epY.get(id)!, OX, objTop + i * ROW)} fill="none" stroke={o.others.length ? 'var(--color-warn)' : 'var(--color-line-hot)'} strokeWidth={1.2} opacity={lit([`o:${o.value}`, `e:${id}`]) ? 0.8 : 0.08} />
      )))}
      {/* Drawn behind the tokens and never takes a click meant for one (Firefox and Safari picked the circle otherwise). */}
      <circle cx={cx} cy={cy} r={r} fill="var(--color-raised)" fillOpacity={0.5} stroke={inv.center.color} strokeWidth={2} pointerEvents="none" />
      <text x={cx} y={cy - r - 8} textAnchor="middle" fontSize={13} fontWeight={600} fill="var(--color-ink)">{inv.center.label}</text>
      {inv.tokens.map((t, i) => (
        <Hit key={t.fingerprint} label={`Token ${TOKEN_KIND[t.kind] ?? t.kind} ${t.fingerprint}, ${t.requests} requests${t.issuer ? `, from ${t.issuer.method} ${t.issuer.pathTemplate}` : ''}`} onClick={() => setHover(`t:${t.fingerprint}`)} onHover={(on) => setHover(on ? `t:${t.fingerprint}` : null)}>
          <circle cx={cx} cy={tokenY(i)} r={12} fill={inv.center.color} opacity={lit([`t:${t.fingerprint}`]) ? 1 : 0.3} />
          {/* The whole token (dot and labels) answers a click, not only the dot. */}
          <rect x={cx - 60} y={tokenY(i) - 14} width={120} height={t.issuer ? 56 : 44} fill="transparent" />
          <text x={cx} y={tokenY(i) + 24} textAnchor="middle" fontSize={10} fill="var(--color-ink)">{TOKEN_KIND[t.kind] ?? t.kind} · {t.fingerprint.slice(0, 6)}</text>
          {t.issuer && <text x={cx} y={tokenY(i) + 36} textAnchor="middle" fontSize={9} fill="var(--color-faint)">from {short(t.issuer.pathTemplate, 22)}</text>}
        </Hit>
      ))}
      {eps.map((e) => (
        <EndpointNode key={e.id} e={e} x={EX} y={epY.get(e.id)!} dim={!lit([`e:${e.id}`, ...inv.tokens.filter((t) => t.endpoints.some((x) => x.endpoint.id === e.id)).map((t) => `t:${t.fingerprint}`), ...inv.objects.filter((o) => o.endpoints.includes(e.id)).map((o) => `o:${o.value}`)])} onClick={() => onEndpoint(e.id)} onHover={(on) => setHover(on ? `e:${e.id}` : null)} />
      ))}
      {inv.objects.map((o, i) => {
        const y = objTop + i * ROW;
        const on = lit([`o:${o.value}`, ...o.endpoints.map((id) => `e:${id}`)]);
        return (
          <g key={o.value} opacity={on ? 1 : 0.35}>
            <Hit label={`Object ID ${o.value}${o.others.length ? `, also answered for ${o.others.map((u) => u.label).join(', ')}` : ''}: investigate it`} onClick={() => setSubject({ kind: 'id', value: o.value })} onHover={(h) => setHover(h ? `o:${o.value}` : null)}>
              <circle cx={OX + 8} cy={y} r={8} fill="var(--color-panel)" stroke={o.others.length ? 'var(--color-warn)' : 'var(--color-line-hot)'} strokeWidth={2} />
              <text x={OX + 22} y={y + 4} fontSize={11} fontFamily="var(--font-mono, monospace)" fill="var(--color-ink)">{short(o.value, 14)}</text>
            </Hit>
            {o.others.slice(0, 3).map((u, k) => (
              <Hit key={u.id} label={`Also answered for ${u.label}: investigate ${u.label}`} onClick={() => u.id !== 'anonymous' && setSubject({ kind: 'user', id: u.id })} onHover={() => undefined}>
                <circle cx={OX + 130 + k * 16} cy={y} r={6} fill={u.color} stroke="var(--color-warn)" strokeDasharray="2 2" />
                <title>{`Also answered for ${u.label}`}</title>
              </Hit>
            ))}
            {o.others.length > 0 && <text x={OX + 130 + Math.min(3, o.others.length) * 16} y={y + 4} fontSize={9} fill="var(--color-warn)">also {short(o.others.map((u) => u.label).join(', '), 18)}</text>}
          </g>
        );
      })}
      <text x={EX} y={18} fontSize={10} fill="var(--color-faint)" letterSpacing={1}>ENDPOINTS REACHED</text>
      <text x={OX} y={18} fontSize={10} fill="var(--color-faint)" letterSpacing={1}>OBJECT IDS ANSWERED</text>
      {(inv.more.tokens > 0 || inv.more.objects > 0) && <text x={W - 10} y={H - 10} textAnchor="end" fontSize={10} fill="var(--color-faint)">{[inv.more.tokens ? `+${inv.more.tokens} tokens` : '', inv.more.objects ? `+${inv.more.objects} IDs` : ''].filter(Boolean).join(' · ')} not drawn</text>}
      {inv.tokens.length === 0 && <text x={W / 2} y={cy} textAnchor="middle" fontSize={12} fill="var(--color-dim)">No requests with this test user&apos;s tokens yet.</text>}
    </svg>
  );
}

function IdGraph({ inv, hover, setHover, onEndpoint, setSubject }: GraphProps<IdInvestigation>) {
  const eps: InvEp[] = [];
  const seen = new Set<string>();
  for (const u of inv.users) for (const e of u.endpoints) if (!seen.has(e.endpoint.id)) { seen.add(e.endpoint.id); eps.push(e.endpoint); }
  const rows = Math.max(eps.length, inv.users.length * 2, 5);
  const H = rows * ROW + 60;
  const uTop = (H - inv.users.length * ROW * 2) / 2 + ROW;
  const uY = (i: number) => uTop + i * ROW * 2;
  const epTop = (H - eps.length * ROW) / 2 + ROW / 2;
  const epY = new Map(eps.map((e, i) => [e.id, epTop + i * ROW]));
  const UX = 170;
  const EX = 560;
  const lit = (keys: string[]) => !hover || keys.includes(hover);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="group" aria-label={`Object ID ${inv.center.value}: ${inv.users.length} users, ${eps.length} endpoints`}>
      {inv.users.map((u, i) => u.endpoints.map((e) => {
        const bad = e.ok === 0;
        return <path key={`${u.user.id}-${e.endpoint.id}`} d={curve(UX + 30, uY(i), EX, epY.get(e.endpoint.id)!)} fill="none" stroke={bad ? 'var(--color-faint)' : u.user.color} strokeWidth={Math.min(3, 1 + Math.log2(e.requests))} strokeDasharray={bad ? '5 4' : undefined} opacity={lit([`u:${u.user.id}`, `e:${e.endpoint.id}`]) ? 0.75 : 0.08} />;
      }))}
      <text x={W / 2} y={22} textAnchor="middle" fontSize={13} fontWeight={600} fontFamily="var(--font-mono, monospace)" fill="var(--color-ink)">ID {inv.center.value}</text>
      {inv.users.map((u, i) => (
        <Hit key={u.user.id} label={`${u.user.label}: ${u.endpoints.filter((e) => e.ok > 0).length} answered, ${u.endpoints.filter((e) => e.ok === 0).length} refused or failed${u.user.id !== 'anonymous' ? `; investigate ${u.user.label}` : ''}`} onClick={() => u.user.id !== 'anonymous' && setSubject({ kind: 'user', id: u.user.id })} onHover={(on) => setHover(on ? `u:${u.user.id}` : null)}>
          <circle cx={UX} cy={uY(i)} r={28} fill="var(--color-raised)" stroke={u.user.color} strokeWidth={2} opacity={lit([`u:${u.user.id}`]) ? 1 : 0.35} />
          <text x={UX} y={uY(i) + 4} textAnchor="middle" fontSize={11} fontWeight={600} fill="var(--color-ink)">{short(u.user.label, 10)}</text>
        </Hit>
      ))}
      {eps.map((e) => (
        <EndpointNode key={e.id} e={e} x={EX} y={epY.get(e.id)!} dim={!lit([`e:${e.id}`, ...inv.users.filter((u) => u.endpoints.some((x) => x.endpoint.id === e.id)).map((u) => `u:${u.user.id}`)])} onClick={() => onEndpoint(e.id)} onHover={(on) => setHover(on ? `e:${e.id}` : null)} />
      ))}
      <text x={10} y={H - 10} fontSize={10} fill="var(--color-faint)">Solid: answered (2xx). Dashed: refused or failed. Two users answered for one object is a lead to check by hand.</text>
      {inv.more.endpoints > 0 && <text x={W - 10} y={H - 10} textAnchor="end" fontSize={10} fill="var(--color-faint)">+{inv.more.endpoints} endpoints not drawn</text>}
      {inv.users.length === 0 && <text x={W / 2} y={H / 2} textAnchor="middle" fontSize={12} fill="var(--color-dim)">No request for this ID in the stored traffic.</text>}
    </svg>
  );
}
