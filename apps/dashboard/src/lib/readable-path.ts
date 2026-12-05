/**
 * A stored query's address carries a long hash before its name
 * (/api/operations/{hex}/Orders/…, or the hash itself in a captured request):
 * lists start at the name, so it is not the part cut off. The full path stays
 * in the title and on the request.
 */
export function readablePath(path: string): string {
  const m = /^.*\/(?:\{hex\}|[0-9a-f]{32,})\/(?=[A-Za-z])/.exec(path);
  return m ? `…/${path.slice(m[0].length)}` : path;
}
