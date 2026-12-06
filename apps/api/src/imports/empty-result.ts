/**
 * A tool that found nothing often still writes a file: nuclei an empty one,
 * dalfox [{}], WhatWeb and wafw00f [] (also when the target did not answer).
 * Such a file is "nothing found", not a failure, and never a duplicate of an
 * earlier empty one.
 */
export function isEmptyResult(buffer: Buffer): boolean {
  if (!Buffer.isBuffer(buffer) || buffer.length > 4096) return false;
  const t = buffer.toString('utf8').replace(/^\uFEFF/, '').trim();
  if (!t) return true;
  try {
    const v: unknown = JSON.parse(t);
    if (Array.isArray(v)) return v.every((x) => x && typeof x === 'object' && !Array.isArray(x) && Object.keys(x).length === 0);
    return Boolean(v && typeof v === 'object' && Object.keys(v).length === 0);
  } catch {
    return false;
  }
}
