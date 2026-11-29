import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, ImagePlus } from 'lucide-react';
import { findingsApi, type DiffRow, type ProofSide } from '../lib/api';
import { Button, cn, ErrorNote } from './ui';

/*
 * Proof view: the finding's baseline and proof side by side, line by line,
 * with what differs marked. Saved as an image, it becomes an attachment the
 * report and platform submissions carry. Everything shown was redacted before
 * it was stored, so the image holds masked values only.
 */

const ROW_TONE: Record<string, { left: string; right: string }> = {
  changed: { left: 'bg-warn/15', right: 'bg-warn/15' },
  removed: { left: 'bg-bad/15', right: '' },
  added: { left: '', right: 'bg-good/15' },
  same: { left: '', right: '' },
};

function Rows({ rows, label }: { rows: DiffRow[]; label: string }) {
  return (
    <div role="table" aria-label={`${label}: baseline and proof`} className="overflow-hidden rounded-md border border-line">
      <div role="row" className="bg-raised px-2 py-1 text-[11px] font-medium uppercase tracking-wider text-dim">{label}</div>
      {rows.map((r, i) =>
        r.kind === 'skipped' ? (
          <div role="row" key={i} className="border-t border-line px-2 py-0.5 text-center text-[11px] text-faint">⋯ {r.count} identical line{r.count === 1 ? '' : 's'} ⋯</div>
        ) : (
          <div role="row" key={i} data-kind={r.kind} className="grid grid-cols-2 border-t border-line/60 font-mono text-[11px] leading-5">
            <div role="cell" className={cn('min-w-0 whitespace-pre-wrap break-all border-r border-line px-2', ROW_TONE[r.kind]?.left)}>{r.left ?? ''}</div>
            <div role="cell" className={cn('min-w-0 whitespace-pre-wrap break-all px-2', ROW_TONE[r.kind]?.right)}>{r.right ?? ''}</div>
          </div>
        ),
      )}
    </div>
  );
}

const sideLabel = (role: string, s: ProofSide) => `${role}${s.identity ? ` · as ${s.identity}` : ''} · ${s.status}`;

/** Renders the server's SVG to a PNG (2× for sharp text), the format every platform accepts. */
async function svgToPng(url: string): Promise<Blob> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not build the image (${res.status})`);
  const svg = await res.text();
  const blobUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    await new Promise<void>((ok, fail) => {
      img.onload = () => ok();
      img.onerror = () => fail(new Error('The image could not be drawn'));
      img.src = blobUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth * 2;
    canvas.height = img.naturalHeight * 2;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No canvas in this browser');
    ctx.scale(2, 2);
    ctx.drawImage(img, 0, 0);
    return await new Promise<Blob>((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error('PNG export failed'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

export function ProofView({ programId, findingId }: { programId: string; findingId: string }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['program', programId, 'proof', findingId], queryFn: () => findingsApi.proof(programId, findingId) });
  const save = useMutation({
    mutationFn: async () => {
      const png = await svgToPng(findingsApi.proofImageUrl(programId, findingId));
      return findingsApi.attach(programId, findingId, new File([png], 'proof-comparison.png', { type: 'image/png' }));
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['program', programId, 'attachments', findingId] }),
  });
  const download = useMutation({
    mutationFn: async () => {
      const png = await svgToPng(findingsApi.proofImageUrl(programId, findingId));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(png);
      a.download = 'proof-comparison.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    },
  });
  const p = q.data?.proof;
  if (!p) return null;
  const c = p.comparison;
  return (
    <section aria-label="Proof view" className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium uppercase tracking-wider text-dim">Proof view</span>
        <span className="text-sm text-ink">{c.summary}</span>
        <div className="ml-auto flex gap-2">
          <Button className="px-2 py-1 text-xs" disabled={save.isPending} onClick={() => save.mutate()} title="Adds the comparison as a PNG attachment; the report and submissions include it">
            <ImagePlus className="h-3.5 w-3.5" aria-hidden /> {save.isSuccess ? 'Saved to attachments' : 'Save as image'}
          </Button>
          <Button className="px-2 py-1 text-xs" disabled={download.isPending} onClick={() => download.mutate()}>
            <Download className="h-3.5 w-3.5" aria-hidden /> PNG
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="text-dim">{sideLabel('Baseline', c.baseline)}{c.baseline.caption && <span className="text-faint"> · {c.baseline.caption}</span>}</div>
        <div className="text-bad">{sideLabel('Proof', c.proof)}{c.proof.caption && <span className="text-faint"> · {c.proof.caption}</span>}</div>
      </div>
      <ol aria-label="Steps as captured" className="ml-5 list-decimal space-y-0.5 text-xs text-ink">
        {c.steps.map((s, i) => <li key={i}>{s}</li>)}
      </ol>
      <Rows rows={c.request} label="Request" />
      <Rows rows={c.response} label="Response" />
      {(c.changes.length > 0 || c.facts.length > 0) && (
        <ul className="space-y-0.5 text-xs text-dim">
          {c.changes.map((x, i) => <li key={`c${i}`}><span className="text-warn">Changed</span> {x.text}</li>)}
          {c.facts.map((f, i) => <li key={`f${i}`}>{f}</li>)}
        </ul>
      )}
      <ErrorNote error={q.error ?? save.error ?? download.error} />
    </section>
  );
}
