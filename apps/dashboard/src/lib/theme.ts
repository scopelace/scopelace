import { useCallback, useEffect, useState } from 'react';

export type ThemePreference = 'dark' | 'light' | 'system';
const KEY = 'scopelace.theme';
const LIGHT = '(prefers-color-scheme: light)';

export function readPreference(): ThemePreference {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'system' || v === 'dark' ? v : 'dark';
  } catch {
    return 'dark';
  }
}

function resolve(pref: ThemePreference): 'dark' | 'light' {
  if (pref !== 'system') return pref;
  return typeof window !== 'undefined' && window.matchMedia?.(LIGHT).matches ? 'light' : 'dark';
}

export function applyTheme(pref: ThemePreference): void {
  const theme = resolve(pref);
  document.documentElement.classList.toggle('light', theme === 'light');
  document.documentElement.classList.toggle('dark', theme === 'dark');
}

/** Theme preference with persistence; "system" follows the OS live. */
export function useTheme() {
  const [pref, setPref] = useState<ThemePreference>(readPreference);
  useEffect(() => {
    applyTheme(pref);
    // Other theme switches on the page (sidebar, Settings) stay in step.
    const sync = (e: Event) => setPref((e as CustomEvent<ThemePreference>).detail);
    window.addEventListener('scopelace:theme', sync);
    if (pref !== 'system' || !window.matchMedia) return () => window.removeEventListener('scopelace:theme', sync);
    const q = window.matchMedia(LIGHT);
    const on = () => applyTheme('system');
    q.addEventListener('change', on);
    return () => {
      q.removeEventListener('change', on);
      window.removeEventListener('scopelace:theme', sync);
    };
  }, [pref]);
  const cycle = useCallback(() => {
    setPref((p) => {
      const next: ThemePreference = p === 'dark' ? 'light' : p === 'light' ? 'system' : 'dark';
      try {
        localStorage.setItem(KEY, next);
      } catch {
        // Storage may be blocked; the choice then lasts for this tab only.
      }
      queueMicrotask(() => window.dispatchEvent(new CustomEvent('scopelace:theme', { detail: next })));
      return next;
    });
  }, []);
  return { pref, cycle };
}
