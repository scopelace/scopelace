/*
 * What you had selected, kept per program for this tab, so Traffic and the Map
 * open where you left them. The address stays the source of truth: this only
 * fills it in when you arrive without one.
 */
const key = (programId: string, what: string) => `scopelace.view.${programId}.${what}`;

export function recall(programId: string, what: 'focus' | 'traffic'): string | null {
  try {
    return sessionStorage.getItem(key(programId, what));
  } catch {
    return null;
  }
}

export function remember(programId: string, what: 'focus' | 'traffic', value: string | null): void {
  try {
    if (value) sessionStorage.setItem(key(programId, what), value);
    else sessionStorage.removeItem(key(programId, what));
  } catch {
    /* storage unavailable: the address still carries the selection */
  }
}

/** The capture window and source chosen on Traffic, which the Map's evidence panel applies too. */
export function rememberedWindow(programId: string): { from: string; to: string; source: string } {
  const p = new URLSearchParams(recall(programId, 'traffic') ?? '');
  return { from: p.get('from') ?? '', to: p.get('to') ?? '', source: p.get('source') ?? '' };
}
