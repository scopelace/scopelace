/** The most of one answer from a local proxy that is read. A video or download in its history can be hundreds of megabytes. */
export const ANSWER_LIMIT = 48 * 1024 * 1024;

/** The body as text, or null when it is longer than the limit. Throws if it stops part way. */
export async function readCapped(res: Response): Promise<string | null> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += (chunk as Uint8Array).byteLength;
    if (size > ANSWER_LIMIT) return null;
    chunks.push(chunk as Uint8Array);
  }
  return Buffer.concat(chunks).toString('utf8');
}
