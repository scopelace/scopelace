export const RELEASES_API = 'https://api.github.com/repos/scopelace/scopelace/releases/latest';
export const RELEASES_PAGE = 'https://github.com/scopelace/scopelace/releases';

const parts = (v: string) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim())?.slice(1).map(Number);

/** Whether `latest` is a higher x.y.z than `current`; anything else is not an update. */
export function isNewer(latest: string, current: string): boolean {
  const a = parts(latest);
  const b = parts(current);
  if (!a || !b) return false;
  const i = a.findIndex((n, k) => n !== b[k]);
  return i >= 0 && a[i]! > b[i]!;
}

export async function latestRelease(current: string, get: typeof fetch = fetch) {
  const res = await get(RELEASES_API, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'ScopeLace' }, redirect: 'error', signal: AbortSignal.timeout(8000) });
  if (res.status === 404) return { current, latest: null, newer: false, page: RELEASES_PAGE };
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const tag = ((await res.json()) as { tag_name?: unknown }).tag_name;
  const latest = typeof tag === 'string' && parts(tag) ? tag.replace(/^v/, '') : null;
  // The link is fixed here: nothing from the answer is turned into an address.
  return { current, latest, newer: latest ? isNewer(latest, current) : false, page: RELEASES_PAGE };
}
