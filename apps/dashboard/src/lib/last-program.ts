/** The program you worked on last in this browser, so signing in brings you back to it. */
const KEY = 'scopelace.lastProgram';

export function readLastProgram(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function rememberProgram(id: string | null) {
  try {
    if (id) localStorage.setItem(KEY, id);
    else localStorage.removeItem(KEY);
  } catch {
    // Storage blocked: you start at the first program instead.
  }
}

/** Where to go after sign-in: the last program if it still exists, else the first, else setup. */
export function landingFor(programs: { id: string }[]): string {
  const last = readLastProgram();
  const p = programs.find((x) => x.id === last) ?? programs[0];
  return p ? `/p/${p.id}/overview` : '/new';
}

/** The last page you worked on in a program (not the Overview), for "Continue investigation". */
export function rememberPage(programId: string, path: string) {
  try {
    localStorage.setItem(`scopelace.lastPage.${programId}`, path);
  } catch {
    // Storage blocked: the button opens the test queue instead.
  }
}
export function lastPage(programId: string): string | null {
  try {
    const v = localStorage.getItem(`scopelace.lastPage.${programId}`);
    return v && v.startsWith(`/p/${programId}/`) ? v : null;
  } catch {
    return null;
  }
}
