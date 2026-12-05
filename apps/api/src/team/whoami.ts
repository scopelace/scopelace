import { join } from 'node:path';
import { programSegment } from '../common/program-segment';
import { readSecretFile } from '../common/secret-file';

/**
 * The name your teammates see on your claims and comments: the team-folder
 * name for this program when one is set, else the sign-in username.
 */
export function teamName(dataDir: string, programId: string, username: string | null | undefined): string | null {
  const raw = readSecretFile(join(dataDir, 'team', `${programSegment(programId)}.json`));
  if (raw) {
    try {
      const h = (JSON.parse(raw) as { handle?: unknown }).handle;
      if (typeof h === 'string' && h) return h;
    } catch {
      // fall back to the username
    }
  }
  return username ?? null;
}
