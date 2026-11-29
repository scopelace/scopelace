export type DiffLine = { kind: 'same' | 'left' | 'right'; text: string };

/**
 * Line diff by longest common subsequence. Large inputs (over 1500 lines a
 * side) fall back to a set comparison so the page stays responsive.
 */
export function diffLines(a: string, b: string): DiffLine[] {
  const x = a.split('\n');
  const y = b.split('\n');
  if (x.length > 1500 || y.length > 1500) {
    const ys = new Set(y);
    const xs = new Set(x);
    return [...x.map((t) => ({ kind: ys.has(t) ? 'same' : 'left', text: t }) as DiffLine), ...y.filter((t) => !xs.has(t)).map((t) => ({ kind: 'right', text: t }) as DiffLine)];
  }
  const n = x.length;
  const m = y.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i]![j] = x[i] === y[j] ? L[i + 1]![j + 1]! + 1 : Math.max(L[i + 1]![j]!, L[i]![j + 1]!);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) {
      out.push({ kind: 'same', text: x[i]! });
      i++;
      j++;
    } else if (L[i + 1]![j]! >= L[i]![j + 1]!) out.push({ kind: 'left', text: x[i++]! });
    else out.push({ kind: 'right', text: y[j++]! });
  }
  while (i < n) out.push({ kind: 'left', text: x[i++]! });
  while (j < m) out.push({ kind: 'right', text: y[j++]! });
  return out;
}
