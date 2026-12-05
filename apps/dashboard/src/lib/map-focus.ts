import { useCallback, useEffect } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { recall, remember } from './view-memory';

/**
 * The selected operation, kept in the address (?focus=<id>) so every view of
 * the Map opens on it and a link shares it, and remembered for this tab so it
 * is still selected after a visit to Traffic.
 */
export function useMapFocus(): [string | null, (id: string | null) => void] {
  const { programId = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const inAddress = params.get('focus');
  const focus = inAddress ?? recall(programId, 'focus');
  useEffect(() => {
    if (inAddress) remember(programId, 'focus', inAddress);
  }, [programId, inAddress]);
  const set = useCallback(
    (id: string | null) => {
      remember(programId, 'focus', id);
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (id) next.set('focus', id);
          else next.delete('focus');
          return next;
        },
        { replace: true },
      );
    },
    [programId, setParams],
  );
  return [focus, set];
}
