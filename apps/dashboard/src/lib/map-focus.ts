import { useCallback } from 'react';
import { useSearchParams } from 'react-router';

/**
 * The endpoint the Map is focused on, kept in the address (?focus=<id>) so
 * every lens opens on it and a link shares it.
 */
export function useMapFocus(): [string | null, (id: string | null) => void] {
  const [params, setParams] = useSearchParams();
  const focus = params.get('focus');
  const set = useCallback(
    (id: string | null) => {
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
    [setParams],
  );
  return [focus, set];
}
