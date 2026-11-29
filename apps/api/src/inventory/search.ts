import { BadRequestException } from '@nestjs/common';
import { credentialsOf, type HarEntry, matchQuery, parseQuery, QueryError, queryUsesUser } from '@scopelace/core';
import type { PrismaService } from '../prisma/prisma.service';

const BATCH = 500;
/** At most this many requests are read per search (newest first). */
const SCAN_LIMIT = 20_000;

/**
 * The traffic query language over stored, redacted traffic: newest first,
 * in batches, up to SCAN_LIMIT requests read. Says how far it looked, so a
 * page or a script can tell "no match" from "not searched".
 */
export async function searchTraffic(prisma: PrismaService, programId: string, query: string, take: number) {
  let ast;
  try {
    ast = parseQuery(query);
  } catch (e) {
    if (e instanceof QueryError) throw new BadRequestException({ statusCode: 400, message: e.message, at: e.at });
    throw e;
  }
  const limit = Math.min(Math.max(take, 1), 500);
  let who: (e: HarEntry) => string | null = () => null;
  if (queryUsesUser(ast)) {
    const ids = await prisma.identity.findMany({ where: { programId }, select: { label: true, fingerprints: true } });
    const owner = new Map<string, string>();
    for (const i of ids) for (const fp of i.fingerprints as string[]) owner.set(fp, i.label);
    who = (e) => credentialsOf(e).filter((c) => c.use === 'sent').map((c) => owner.get(c.fingerprint)).find(Boolean) ?? null;
  }
  const total = await prisma.exchange.count({ where: { programId } });
  const rows: Record<string, unknown>[] = [];
  let scanned = 0;
  let cursor: string | undefined;
  while (rows.length < limit && scanned < SCAN_LIMIT) {
    const batch = await prisma.exchange.findMany({
      where: { programId },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      take: BATCH,
      ...(cursor && { cursor: { id: cursor }, skip: 1 }),
    });
    if (batch.length === 0) break;
    for (const r of batch) {
      scanned++;
      const entry = r.entry as unknown as HarEntry;
      if (matchQuery(ast, { entry, user: who(entry) })) {
        const { entry: _omit, ...row } = r;
        rows.push(row);
        if (rows.length >= limit) break;
      }
    }
    cursor = batch[batch.length - 1]!.id;
    if (batch.length < BATCH) break;
  }
  // complete: every stored request was looked at, so "no more matches" is certain.
  return { rows, scanned, total, complete: scanned >= total };
}
