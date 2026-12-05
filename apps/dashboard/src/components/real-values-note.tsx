import { setValuesHidden, type useRealValues } from '../lib/real-values';

/** Says whether the request on screen carries real values, with the switch to hide them. */
export function RealValuesNote({ state }: { state: ReturnType<typeof useRealValues> }) {
  const { hide, found, stillMasked } = state;
  if (!found && !stillMasked) return null;
  return (
    <p className="text-xs text-dim" role="status">
      {found > 0 && (hide ? 'Real values are hidden. ' : `${found} real value${found === 1 ? '' : 's'} shown (reports, exports and AI stay masked). `)}
      {found > 0 && <button type="button" onClick={() => setValuesHidden(!hide)} className="text-accent hover:underline">{hide ? 'Show' : 'Hide'}</button>}
      {stillMasked > 0 && ` ${stillMasked} value${stillMasked === 1 ? '' : 's'} not kept: capture the request again from your browser through the proxy, with keeping on.`}
    </p>
  );
}
