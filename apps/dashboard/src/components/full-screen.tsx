import { Minimize2 } from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

/**
 * The flow over the whole app: a layer of its own on top of the sidebar and the
 * header (a portal on the page body, so nothing of the page shows through), with
 * a title bar and Exit. The page behind does not scroll; focus moves in and back.
 */
export function FullScreen({ on, title, onExit, children }: { on: boolean; title: string; onExit: () => void; children: ReactNode }) {
  const exit = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onExit(); };
    window.addEventListener('keydown', key);
    const back = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    exit.current?.focus();
    return () => { window.removeEventListener('keydown', key); document.body.style.overflow = overflow; back?.focus?.(); };
  }, [on]);
  if (!on) return <>{children}</>;
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={`${title}, full screen`} className="fixed inset-0 z-[1000] flex flex-col bg-base">
      <header className="flex shrink-0 items-center gap-3 border-b border-line bg-panel px-4 py-2">
        <span className="eyebrow">Full screen</span>
        <h2 className="min-w-0 truncate font-mono text-sm text-ink">{title}</h2>
        <span className="ml-auto hidden text-[11px] text-faint sm:inline">Esc to leave</span>
        <button ref={exit} type="button" onClick={onExit} className="inline-flex items-center gap-1.5 rounded-lg border border-line px-2 py-1 text-xs text-dim hover:text-ink">
          <Minimize2 className="h-3.5 w-3.5" aria-hidden /> Exit full screen
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-auto p-4">{children}</div>
    </div>,
    document.body,
  );
}

