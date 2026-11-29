import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';

/*
 * Keyboard shortcuts: "?" lists them, "g" then a letter jumps to a page.
 * Ignored while typing in a field, so they never get in the way of text.
 */

export const GO: Record<string, [string, string]> = {
  o: ['overview', 'Overview'],
  i: ['import', 'Import'],
  t: ['traffic', 'Traffic'],
  e: ['endpoints', 'Endpoints'],
  m: ['map', 'Map'],
  a: ['access', 'Access Matrix'],
  b: ['returned', 'Back from Proxy'],
  f: ['findings', 'Findings'],
  r: ['report', 'Report'],
  s: ['scope', 'Scope & Targets'],
};

const OTHER: [string, string][] = [
  ['⌘K / Ctrl K', 'Search pages, help and your data'],
  ['j / k', 'Next / previous row in lists'],
  ['Esc', 'Close a dialog, unpin a graph card, leave full screen'],
  ['Enter / Shift+Enter', 'Next / previous match in a graph search'],
  ['?', 'This list'],
];

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export function Shortcuts({ programId }: { programId: string | undefined }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const pendingG = useRef<number | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      if (e.key === '?') {
        e.preventDefault();
        setOpen((o) => !o);
        return;
      }
      if (pendingG.current !== null) {
        window.clearTimeout(pendingG.current);
        pendingG.current = null;
        const dest = GO[e.key.toLowerCase()];
        if (dest && programId) {
          e.preventDefault();
          navigate(`/p/${programId}/${dest[0]}`);
        }
        return;
      }
      if (e.key === 'g') pendingG.current = window.setTimeout(() => (pendingG.current = null), 1200);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigate, programId]);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) d.showModal?.();
    if (!open && d.open) d.close?.();
  }, [open]);

  return (
    <dialog ref={dialog} onClose={() => setOpen(false)} aria-label="Keyboard shortcuts" className="m-auto w-full max-w-lg border border-line bg-panel p-0 text-ink backdrop:bg-black/60">
      <div className="p-5">
        <h2 className="font-mono text-sm font-semibold tracking-[0.18em]">KEYBOARD SHORTCUTS</h2>
        <div className="mt-4 grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
          <div className="col-span-2 eyebrow mb-1">Go to (press g, then)</div>
          {Object.entries(GO).map(([k, [, label]]) => (
            <div key={k} className="flex items-center justify-between gap-2">
              <span className="text-dim">{label}</span>
              <kbd className="rounded border border-line px-1.5 font-mono text-xs">g {k}</kbd>
            </div>
          ))}
          <div className="col-span-2 eyebrow mt-3 mb-1">Everywhere</div>
          {OTHER.map(([k, label]) => (
            <div key={k} className="col-span-2 flex items-center justify-between gap-2">
              <span className="text-dim">{label}</span>
              <kbd className="rounded border border-line px-1.5 font-mono text-xs">{k}</kbd>
            </div>
          ))}
        </div>
        <div className="mt-5 text-right">
          <button type="button" onClick={() => setOpen(false)} className="rounded-md border border-line px-3 py-1 text-sm hover:border-accent">Close</button>
        </div>
      </div>
    </dialog>
  );
}
