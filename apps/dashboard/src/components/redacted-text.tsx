const MARKER = /(\[REDACTED:[a-z-]+(?::[0-9a-f]{8})?\])/g;

/**
 * Shows captured text safely: always as text (React escapes it), never as
 * HTML. Masked values become chips; equal fingerprints mean the same secret.
 */
export function RedactedText({ text }: { text: string }) {
  const parts = text.split(MARKER);
  return (
    <>
      {parts.map((part, i) => {
        if (i % 2 === 0) return part;
        const [, kind = 'secret', fp] = /^\[REDACTED:([a-z-]+)(?::([0-9a-f]{8}))?\]$/.exec(part) ?? [];
        return (
          <span
            key={i}
            title={fp ? `Masked ${kind}. Fingerprint ${fp}: the same value elsewhere has the same fingerprint.` : `Masked ${kind}`}
            className="mx-0.5 inline-flex items-center rounded border border-warn/40 bg-warn/10 px-1 font-mono text-[11px] text-warn"
          >
            {kind}
            {fp && <span className="ml-1 opacity-70">{fp}</span>}
          </span>
        );
      })}
    </>
  );
}

export function prettyBody(text: string | undefined, mimeType?: string): string {
  if (!text) return '';
  if (/json/i.test(mimeType ?? '') || /^\s*[[{]/.test(text)) {
    try {
      return JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      return text;
    }
  }
  return text;
}
