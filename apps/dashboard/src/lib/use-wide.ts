import { useEffect, useState } from 'react';

/** True on wide screens (1536 px and up, Tailwind's 2xl): pages can use a second column there instead of stretching. */
export function useWide(query = '(min-width: 1536px)'): boolean {
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const m = window.matchMedia(query);
    const on = () => setWide(m.matches);
    on();
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, [query]);
  return wide;
}
