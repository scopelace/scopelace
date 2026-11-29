import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileJson, Pencil, Plus, Sparkles, Trash2, Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Button, cn, ErrorNote, PageHeader, Panel } from '../components/ui';
import { useParams } from 'react-router';
import { ReaderCatalog } from '../components/reader-catalog';
import { type ReaderDef, readersApi } from '../lib/api';

/*
 * Tool readers: the built-in ones, and readers you define for tools
 * ScopeLace does not know yet, by saying which field is which. Try one on a
 * sample before saving; export it as a file to share; import someone
 * else's. A reader only maps fields: it cannot run anything.
 */

const INPUT = 'mt-1 w-full rounded-lg border border-line bg-raised px-2.5 py-1.5 text-sm text-ink outline-none focus:border-accent';
const MAP_FIELDS: { key: keyof ReaderDef['map']; label: string; hint: string }[] = [
  { key: 'url', label: 'URL', hint: 'Full URL, or a path when a host field is mapped too' },
  { key: 'host', label: 'Host', hint: 'Host name, when there is no full URL' },
  { key: 'port', label: 'Port', hint: 'Optional' },
  { key: 'title', label: 'Title', hint: 'What was found' },
  { key: 'severity', label: 'Severity', hint: 'info/low/medium/high/critical, or map the tool’s words below' },
  { key: 'ruleId', label: 'Check id', hint: 'The tool’s check or template name' },
  { key: 'method', label: 'Method', hint: 'HTTP method (GET when missing)' },
  { key: 'status', label: 'Status', hint: 'HTTP status' },
  { key: 'detail', label: 'Details', hint: 'Longer description' },
];

const EMPTY: ReaderDef = { id: '', name: '', format: 'jsonl', detect: { keys: [] }, produces: 'finding', leadKind: 'route', map: {}, defaultSeverity: 'info' };

/** Field names a sample offers: dot paths of the first JSON record, CSV columns, or the pattern's group names. */
function sampleFields(def: ReaderDef, sample: string): string[] {
  const t = sample.trim();
  if (!t) return [];
  const paths = (o: unknown, pre = ''): string[] =>
    o && typeof o === 'object' && !Array.isArray(o)
      ? Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? paths(v, `${pre}${k}.`) : [`${pre}${k}`]))
      : [];
  try {
    if (def.format === 'jsonl') return paths(JSON.parse(t.split('\n')[0]!));
    if (def.format === 'json') {
      let v: unknown = JSON.parse(t);
      for (const p of (def.recordsPath ?? '').split('.').filter(Boolean)) v = v && typeof v === 'object' ? (v as Record<string, unknown>)[p] : undefined;
      return Array.isArray(v) ? paths(v[0]) : [];
    }
    if (def.format === 'csv') return t.split('\n')[0]!.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
    return [...(def.linePattern ?? '').matchAll(/\(\?<([A-Za-z_]\w*)>/g)].map((m) => m[1]!);
  } catch {
    return [];
  }
}

function download(def: ReaderDef) {
  const blob = new Blob([JSON.stringify(def, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `scopelace-reader-${def.id}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function Builder({ initial, onDone }: { initial: ReaderDef; onDone: () => void }) {
  const qc = useQueryClient();
  const [def, setDef] = useState<ReaderDef>(initial);
  const [sample, setSample] = useState('');
  const [fileName, setFileName] = useState('');
  const [sevText, setSevText] = useState(Object.entries(initial.severityMap ?? {}).map(([k, v]) => `${k}=${v}`).join(', '));
  const fields = useMemo(() => sampleFields(def, sample), [def, sample]);
  const set = (p: Partial<ReaderDef>) => setDef({ ...def, ...p });
  const setMap = (k: keyof ReaderDef['map'], v: string) => {
    const map = { ...def.map } as Record<string, unknown>;
    if (v) map[k] = v;
    else delete map[k];
    set({ map: map as ReaderDef['map'] });
  };
  const final = (): ReaderDef => {
    const severityMap = Object.fromEntries(sevText.split(',').map((p) => p.split('=').map((x) => x.trim())).filter((p) => p.length === 2 && p[0] && p[1]));
    const detect = Object.fromEntries(Object.entries(def.detect).filter(([, v]) => (Array.isArray(v) ? v.length : v)));
    const out: ReaderDef = { ...def, id: def.id || def.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40), detect: detect as ReaderDef['detect'] };
    if (Object.keys(severityMap).length) out.severityMap = severityMap as Record<string, string>;
    else delete out.severityMap;
    if (def.format !== 'json') delete out.recordsPath;
    if (def.format !== 'lines') delete out.linePattern;
    return out;
  };
  const test = useMutation({ mutationFn: () => readersApi.test(final(), sample, fileName) });
  // The local model fills in the form from the sample; the person checks it, tries it and saves.
  const suggest = useMutation({
    mutationFn: () => readersApi.suggest(sample, fileName, def.name),
    onSuccess: (r) => {
      setDef({ ...EMPTY, ...r.definition, detect: { ...r.definition.detect }, map: { ...r.definition.map } });
      setSevText(Object.entries(r.definition.severityMap ?? {}).map(([k, v]) => `${k}=${v}`).join(', '));
    },
  });
  const save = useMutation({ mutationFn: () => readersApi.save(final()), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['readers'] }); onDone(); } });
  const list = (v: string) => v.split(',').map((x) => x.trim()).filter(Boolean);

  return (
    <Panel title={initial.id ? `Edit ${initial.name}` : 'New reader'} className="mb-4">
      <datalist id="reader-fields">{fields.map((f) => <option key={f} value={f} />)}</datalist>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm text-dim">Tool name<input aria-label="Reader name" className={INPUT} value={def.name} onChange={(e) => set({ name: e.target.value })} placeholder="Acme scanner" /></label>
            <label className="block text-sm text-dim">Format
              <select aria-label="Format" className={INPUT} value={def.format} onChange={(e) => set({ format: e.target.value as ReaderDef['format'] })}>
                <option value="jsonl">JSON lines (one result per line)</option>
                <option value="json">JSON file with a list</option>
                <option value="csv">CSV with a header row</option>
                <option value="lines">Text lines (pattern)</option>
              </select>
            </label>
          </div>
          {def.format === 'json' && <label className="block text-sm text-dim">Where the list is (dot path, empty = top level)<input className={INPUT} value={def.recordsPath ?? ''} onChange={(e) => set({ recordsPath: e.target.value })} placeholder="results" /></label>}
          {def.format === 'lines' && <label className="block text-sm text-dim">Line pattern with named groups<input aria-label="Line pattern" className={`${INPUT} font-mono`} value={def.linePattern ?? ''} onChange={(e) => set({ linePattern: e.target.value })} placeholder={'^(?<url>https?://\\S+) \\[(?<status>\\d{3})\\]'} /></label>}
          <label className="block text-sm text-dim">Sample of the output (paste a few lines)
            <textarea aria-label="Sample output" className={`${INPUT} font-mono text-xs`} rows={6} value={sample} onChange={(e) => setSample(e.target.value)} />
          </label>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Button className="px-2 py-1 text-xs" onClick={() => suggest.mutate()} disabled={suggest.isPending || sample.trim().length < 20} title={sample.trim().length < 20 ? 'Paste a few lines of the tool output first (at least 20 characters)' : undefined}>
              <Sparkles className="h-3.5 w-3.5" aria-hidden /> {suggest.isPending ? 'Asking the local model…' : 'Suggest with the local model'}
            </Button>
            <span className={sample.trim().length < 20 ? 'text-warn' : 'text-faint'}>{sample.trim().length < 20 ? 'Paste a few lines of the tool output above first (at least 20 characters), then this button works.' : 'Fills in the fields below from the sample. Your local model only; the sample never leaves this computer.'}</span>
          </div>
          {suggest.data && (
            <p role="status" className="text-xs text-good">
              Suggested by {suggest.data.model}: reads {suggest.data.test.counts.findings} findings, {suggest.data.test.counts.leads} leads and {suggest.data.test.counts.traffic} requests from the sample. Check each field, Try it, then Save.
            </p>
          )}
          <ErrorNote error={suggest.error} />
          <label className="block text-sm text-dim">Its file name (optional, for the name rule)<input className={INPUT} value={fileName} onChange={(e) => setFileName(e.target.value)} placeholder="acme-results.jsonl" /></label>
          <fieldset className="rounded-lg border border-line p-3">
            <legend className="px-1 text-xs text-dim">How to recognise its files (at least one)</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {def.format === 'csv' ? (
                <label className="block text-xs text-dim">Columns it always has<input aria-label="Required columns" className={INPUT} value={(def.detect.columns ?? []).join(', ')} onChange={(e) => set({ detect: { ...def.detect, columns: list(e.target.value) } })} placeholder="hostname, port" /></label>
              ) : def.format !== 'lines' ? (
                <label className="block text-xs text-dim">Fields every result has<input aria-label="Required fields" list="reader-fields" className={INPUT} value={(def.detect.keys ?? []).join(', ')} onChange={(e) => set({ detect: { ...def.detect, keys: list(e.target.value) } })} placeholder="check, target.url" /></label>
              ) : null}
              <label className="block text-xs text-dim">Text near the start<input className={INPUT} value={def.detect.contains ?? ''} onChange={(e) => set({ detect: { ...def.detect, contains: e.target.value } })} /></label>
              <label className="block text-xs text-dim">File name pattern<input className={`${INPUT} font-mono`} value={def.detect.fileName ?? ''} onChange={(e) => set({ detect: { ...def.detect, fileName: e.target.value } })} placeholder="^acme-.*\.jsonl$" /></label>
            </div>
          </fieldset>
        </div>
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm text-dim">Each result becomes
              <select aria-label="Each result becomes" className={INPUT} value={def.produces} onChange={(e) => set({ produces: e.target.value as ReaderDef['produces'] })}>
                <option value="finding">an idea to verify (finding)</option>
                <option value="lead">a lead (host, service, route…)</option>
                <option value="traffic">traffic (a request seen)</option>
              </select>
            </label>
            {def.produces === 'lead' && (
              <label className="block text-sm text-dim">Lead kind
                <select className={INPUT} value={def.leadKind ?? 'route'} onChange={(e) => set({ leadKind: e.target.value })}>
                  {['route', 'host', 'service', 'tls', 'parameter', 'secret', 'code'].map((k) => <option key={k}>{k}</option>)}
                </select>
              </label>
            )}
          </div>
          <fieldset className="rounded-lg border border-line p-3">
            <legend className="px-1 text-xs text-dim">Which field is which {fields.length > 0 && <span className="text-good">· {fields.length} fields found in the sample</span>}</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {MAP_FIELDS.map((f) => (
                <label key={f.key} className="block text-xs text-dim" title={f.hint}>{f.label}
                  <input aria-label={`Field for ${f.label}`} list="reader-fields" className={`${INPUT} font-mono`} value={(def.map[f.key] as string | undefined) ?? ''} onChange={(e) => setMap(f.key, e.target.value)} />
                </label>
              ))}
              <label className="block text-xs text-dim sm:col-span-2">Evidence fields (comma-separated)<input list="reader-fields" className={`${INPUT} font-mono`} value={(def.map.evidence ?? []).join(', ')} onChange={(e) => set({ map: { ...def.map, evidence: list(e.target.value) } })} /></label>
            </div>
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs text-dim">Severity when missing
              <select className={INPUT} value={def.defaultSeverity ?? 'info'} onChange={(e) => set({ defaultSeverity: e.target.value })}>{['info', 'low', 'medium', 'high', 'critical'].map((s) => <option key={s}>{s}</option>)}</select>
            </label>
            <label className="block text-xs text-dim">The tool&apos;s severity words<input className={`${INPUT} font-mono`} value={sevText} onChange={(e) => setSevText(e.target.value)} placeholder="P1=critical, P2=high, warn=medium" /></label>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button disabled={!sample.trim() || test.isPending} onClick={() => test.mutate()}>Try on the sample</Button>
            <Button tone="primary" disabled={!def.name.trim() || save.isPending} onClick={() => save.mutate()}>Save reader</Button>
            <Button onClick={onDone}>Cancel</Button>
          </div>
          <ErrorNote error={test.error ?? save.error} />
          {test.data && (
            <div className="rounded-lg border border-line p-3 text-xs" aria-label="Sample result">
              <div className={test.data.matches ? 'text-good' : 'text-warn'}>{test.data.matches ? 'Recognised: files like this will use this reader.' : 'Not recognised: check the recognition rules (or the file name).'}</div>
              <div className="mt-1 text-dim">{test.data.counts.findings} findings · {test.data.counts.leads} leads · {test.data.counts.traffic} requests</div>
              <ul className="mt-2 space-y-0.5 font-mono">
                {test.data.preview.findings.map((f, i) => <li key={`f${i}`}><span className="text-warn">{f.severity}</span> {f.title} <span className="text-faint">{f.url}</span></li>)}
                {test.data.preview.leads.map((l, i) => <li key={`l${i}`}><span className="text-warn">{l.kind}</span> {l.title} <span className="text-faint">{l.location}</span></li>)}
                {test.data.preview.traffic.map((t, i) => <li key={`t${i}`}>{t.method} {t.url} <span className="text-faint">{t.status}</span></li>)}
              </ul>
            </div>
          )}
        </div>
      </div>
    </Panel>
  );
}

export function ReadersPage() {
  const { programId } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['readers'], queryFn: readersApi.list });
  const [editing, setEditing] = useState<ReaderDef | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: ['readers'] });
  const toggle = useMutation({ mutationFn: ({ id, on }: { id: string; on: boolean }) => readersApi.setEnabled(id, on), onSuccess: refresh });
  const remove = useMutation({ mutationFn: (id: string) => readersApi.remove(id), onSuccess: refresh });
  const importFile = async (f: File | undefined) => {
    if (!f) return;
    setImportError(null);
    try {
      await readersApi.save(JSON.parse(await f.text()) as ReaderDef);
      refresh();
    } catch (e) {
      setImportError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow="Capture"
        title="Tool readers"
        help="custom-readers"
        subtitle="Every tool ScopeLace reads, with the command that writes its file into this program's drop folder. For a tool it does not know, make a reader: paste a sample, let your local model suggest the fields (or fill them in), try it, save it. Share a reader as a file."
        action={
          <div className="flex gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-sm text-dim hover:text-ink">
              <Upload className="h-4 w-4" aria-hidden /> Import a reader
              <input type="file" accept=".json,application/json" aria-label="Reader file" className="sr-only" onChange={(e) => void importFile(e.target.files?.[0])} />
            </label>
            <Button tone="primary" onClick={() => setEditing(EMPTY)}><Plus className="h-4 w-4" aria-hidden /> New reader</Button>
          </div>
        }
      />
      {importError && <p className="mb-3 text-sm text-bad">{importError}</p>}
      {editing && <Builder key={editing.id || 'new'} initial={editing} onDone={() => setEditing(null)} />}
      <Panel title={`Your readers (${q.data?.custom.length ?? 0})`} className="mb-4">
        {q.data?.custom.length === 0 && <p className="text-sm text-dim">None yet. <b>New reader</b> walks you through one; <b>Import a reader</b> takes a file someone shared.</p>}
        <ul className="divide-y divide-line">
          {q.data?.custom.map((c) => (
            <li key={c.id} className={cn('flex flex-wrap items-center gap-3 py-2', !c.enabled && 'opacity-60')}>
              <FileJson className="h-4 w-4 text-accent" aria-hidden />
              <span className="text-sm text-ink">{c.name}</span>
              <code className="font-mono text-xs text-faint">custom:{c.id}</code>
              <span className="text-xs text-dim">{c.definition.format} → {c.definition.produces}</span>
              <span className="ml-auto flex items-center gap-2">
                <label className="inline-flex items-center gap-1.5 text-xs text-dim"><input type="checkbox" checked={c.enabled} onChange={(e) => toggle.mutate({ id: c.id, on: e.target.checked })} aria-label={`${c.name} on`} /> on</label>
                <button type="button" onClick={() => setEditing(c.definition)} className="text-dim hover:text-ink" aria-label={`Edit ${c.name}`}><Pencil className="h-4 w-4" /></button>
                <button type="button" onClick={() => download(c.definition)} className="text-dim hover:text-ink" aria-label={`Export ${c.name}`}><Download className="h-4 w-4" /></button>
                <button type="button" onClick={() => remove.mutate(c.id)} className="inline-grid h-6 w-6 shrink-0 place-items-center rounded-md text-faint transition hover:bg-bad/10 hover:text-bad" aria-label={`Delete ${c.name}`}><Trash2 className="h-4 w-4" /></button>
              </span>
            </li>
          ))}
        </ul>
        <ErrorNote error={q.error ?? toggle.error ?? remove.error} />
      </Panel>
      <h2 className="mb-2 mt-6 text-sm font-semibold text-ink">What ScopeLace reads ({q.data?.builtIn.length ?? 0} formats), and the command for each</h2>
      <ReaderCatalog programId={programId} />
    </div>
  );
}
