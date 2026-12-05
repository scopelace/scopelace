import { cn } from './ui';

/*
 * Which app an operation belongs to, when a program covers more than one host:
 * the name always, and a colour that stays the same for that name.
 */
const TONES = ['bg-info', 'bg-violet', 'bg-warn', 'bg-accent', 'bg-good'];

export const hostTone = (host: string) => TONES[[...host].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % TONES.length]!;

export function HostTag({ host, className }: { host: string; className?: string }) {
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-1 rounded border border-line px-1.5 font-mono text-[11px] text-dim', className)} title={`Host ${host}`}>
      <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', hostTone(host))} aria-hidden />
      <span className="truncate">{host}</span>
    </span>
  );
}
