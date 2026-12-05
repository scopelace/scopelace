import { type ReactNode, useState } from 'react';

const CLAMP = { 2: 'line-clamp-2', 3: 'line-clamp-3' } as const;

/** A long address or header value, shown in a few lines until asked for in full. */
export function LongText({ children, lines, length, className }: { children: ReactNode; lines: keyof typeof CLAMP; length: number; className?: string }) {
  const [all, setAll] = useState(false);
  // Roughly what fits in that many lines of the narrowest panel.
  const long = length > lines * 70;
  return (
    <div className={className}>
      <div className={long && !all ? CLAMP[lines] : undefined}>{children}</div>
      {long && <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="font-sans text-[11px] text-accent hover:underline">{all ? 'Show less' : 'Show all'}</button>}
    </div>
  );
}
