import type { AppEvent } from '../events/events.service';

export type Level = 'info' | 'success' | 'warning' | 'error';
export const LEVELS: Level[] = ['info', 'success', 'warning', 'error'];
export const levelRank = (l: string) => Math.max(0, LEVELS.indexOf(l as Level));

export interface NotificationDraft {
  kind: string;
  level: Level;
  /** In-app text. May name local things (file names), never captured values. */
  title: string;
  body?: string;
  link?: string;
  /**
   * The only text that may leave this machine (ntfy). Built from a fixed
   * label and numbers, nothing else: no hosts, paths, file names or values.
   */
  push: string;
  dedupeKey?: string;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : 0);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Turns a dashboard event into a notification, or null for events that are only progress. */
export function describeEvent(e: AppEvent): NotificationDraft | null {
  const d = e.data ?? {};
  const p = e.programId ? `/p/${e.programId}` : '';
  switch (e.type) {
    case 'rules.matched': {
      const added = num(d['added']);
      const high = num(d['high']);
      return {
        kind: 'rules.matched',
        level: high ? 'warning' : 'info',
        title: `Watch rules: ${plural(added, 'new match', 'new matches')}${high ? ` (${high} high)` : ''}`,
        body: 'From the latest import. Review them on Watch Rules.',
        link: `${p}/rules`,
        push: `Watch rules: ${plural(added, 'new match', 'new matches')}${high ? `, ${high} high` : ''}`,
      };
    }
    case 'import.completed': {
      // A Caido sync reports itself as caido.synced; don't announce it twice.
      if (d['adapter'] === 'caido') return null;
      const kept = num(d['kept']);
      const refused = num((d['refused'] as { total?: unknown } | undefined)?.total);
      const declared = num(d['declared']);
      if (d['dryRun']) return null;
      if (kept === 0 && declared === 0 && refused > 0) {
        return {
          kind: 'import.all-refused',
          level: 'warning',
          title: refused === 1 ? 'Import kept nothing: the one request was out of scope' : `Import kept nothing: all ${refused} requests were out of scope`,
          body: 'Check that the right program is selected and that its scope covers these hosts.',
          link: `${p}/import`,
          push: `Import kept nothing: ${plural(refused, 'request')} out of scope`,
        };
      }
      const duplicates = num(d['duplicates']);
      // Everything was already here (the same capture or tool file again): say that, not "0 requests kept".
      if (kept === 0 && declared === 0 && refused === 0 && duplicates > 0) {
        return {
          kind: 'import.completed',
          level: 'info',
          title: `Already imported: nothing new (${plural(duplicates, 'request')} already stored)`,
          ...(typeof d['fileName'] === 'string' && { body: d['fileName'] }),
          link: `${p}/import`,
          push: 'Already imported: nothing new',
        };
      }
      const what = declared > 0 ? plural(declared, 'declared endpoint') : `${plural(kept, 'request')} kept`;
      return {
        kind: 'import.completed',
        level: 'success',
        title: `Import finished: ${what}${refused ? `, ${refused} refused` : ''}`,
        ...(typeof d['fileName'] === 'string' && { body: d['fileName'] }),
        link: `${p}/import`,
        push: `Import finished: ${what}${refused ? `, ${refused} refused` : ''}`,
      };
    }
    case 'import.failed':
      return {
        kind: 'import.failed',
        level: 'error',
        title: 'Import failed',
        ...(typeof d['error'] === 'string' && { body: d['error'].slice(0, 300) }),
        link: `${p}/import`,
        push: 'Import failed',
      };
    case 'caido.synced': {
      const kept = num(d['kept']);
      if (kept === 0) return null;
      return {
        kind: 'caido.synced',
        level: 'info',
        title: `Caido sync: ${plural(kept, 'new request')}`,
        link: `${p}/traffic`,
        push: `Caido sync: ${plural(kept, 'new request')}`,
      };
    }
    case 'ai.updated': {
      if (d['status'] === 'done') {
        const h = num(d['hypotheses']);
        // The model's own estimate of how bad an idea would be if proven: still an idea to verify.
        const high = num(d['high']);
        return {
          kind: 'ai.done',
          level: high > 0 ? 'warning' : 'success',
          title: `AI analysis finished: ${plural(h, 'hypothesis', 'hypotheses')} to verify${high ? ` (${high} rated high or critical by the model)` : ''}`,
          link: `${p}/findings`,
          push: `AI analysis: ${plural(h, 'idea')} to verify${high ? `, ${high} rated high` : ''}`,
        };
      }
      if (d['status'] === 'failed') {
        return { kind: 'ai.failed', level: 'error', title: 'AI analysis failed', body: 'Open AI Operations to see the error and retry.', link: `${p}/ai`, push: 'AI analysis failed' };
      }
      return null;
    }
    case 'tool.findings': {
      const added = num(d['added']);
      const high = num(d['high']);
      const tool = typeof d['tool'] === 'string' && /^[a-z]{2,20}$/.test(d['tool']) ? d['tool'] : 'tool';
      return {
        kind: 'tool.findings',
        level: high > 0 ? 'warning' : 'success',
        title: `${tool}: ${plural(added, 'finding')} to verify${high ? ` (${high} high or critical)` : ''}`,
        link: `${p}/findings`,
        push: `${tool}: ${plural(added, 'finding')} to verify${high ? `, ${high} high` : ''}`,
      };
    }
    case 'tool.leads': {
      const added = num(d['added']);
      const high = num(d['high']);
      const tool = typeof d['tool'] === 'string' && /^[a-z0-9]{2,20}$/.test(d['tool']) ? d['tool'] : 'tool';
      return {
        kind: 'tool.leads',
        level: high > 0 ? 'warning' : 'info',
        title: `${tool}: ${plural(added, 'new lead')} to review${high ? ` (${high} high or critical)` : ''}`,
        link: `${p}/leads`,
        push: `${tool}: ${plural(added, 'lead')}${high ? `, ${high} high` : ''}`,
      };
    }
    case 'hypothesis.updated':
      if (d['status'] !== 'confirmed') return null;
      return { kind: 'hypothesis.confirmed', level: 'success', title: 'A hypothesis was confirmed as a finding', link: `${p}/findings`, push: 'Hypothesis confirmed' };
    case 'module.finished':
      return { kind: 'module.finished', level: 'info', title: 'Operations module finished', link: `${p}/operations/${String(d['operationId'] ?? '')}`, push: 'Module finished' };
    case 'program.updated':
      if (d['killSwitch'] === true) {
        return { kind: 'kill-switch.on', level: 'warning', title: 'Kill switch turned ON: nothing is processed for this program', link: `${p}/scope`, push: 'Kill switch ON' };
      }
      if (d['killSwitch'] === false) {
        return { kind: 'kill-switch.off', level: 'info', title: 'Kill switch turned off', link: `${p}/scope`, push: 'Kill switch off' };
      }
      return null;
    default:
      return null;
  }
}

/**
 * A reminder when a program's authorization is about to run out (or has).
 * One per program per day, so a restart doesn't repeat it.
 */
export function describeExpiry(programId: string, expiresAt: string, now: Date): NotificationDraft | null {
  const today = now.toISOString().slice(0, 10);
  const days = Math.round((Date.parse(`${expiresAt}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
  if (days > 3) return null;
  const expired = days < 0;
  const when = expired ? `expired on ${expiresAt}` : days === 0 ? 'ends today' : `ends in ${plural(days, 'day')} (${expiresAt})`;
  return {
    kind: expired ? 'authorization.expired' : 'authorization.expiring',
    level: expired ? 'error' : 'warning',
    title: `Authorization ${when}`,
    body: expired ? 'Traffic for this program is now refused. Renew the authorization in the scope file to continue.' : 'Renew it in the scope file before it lapses; after that, traffic is refused.',
    link: `/p/${programId}/scope`,
    push: expired ? 'Authorization expired' : `Authorization ${days === 0 ? 'ends today' : `ends in ${plural(days, 'day')}`}`,
    dedupeKey: `expiry:${programId}:${today}`,
  };
}
