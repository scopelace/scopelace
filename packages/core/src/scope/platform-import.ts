/*
 * Program scope from what the platforms hand out, without a model:
 *   - HackerOne's "Download CSV" on a program's scope page;
 *   - HackerOne's API (structured_scopes JSON);
 *   - one program from the community bounty-targets-data files
 *     (hackerone, bugcrowd, intigriti, yeswehack, federacy shapes).
 * Web targets become wizard lines; mobile apps, source code, hardware and
 * the like are listed as skipped. Nothing is saved here: the person checks
 * every line in the setup wizard.
 */

export type ScopePlatform = 'hackerone' | 'bugcrowd' | 'intigriti' | 'yeswehack' | 'federacy' | 'unknown';

export interface PlatformScope {
  platform: ScopePlatform;
  name: string;
  url: string | null;
  include: string[];
  exclude: string[];
  /** Targets that are not web hosts (apps, repositories, hardware…). */
  skipped: { target: string; type: string; inScope: boolean }[];
  /** Per-target notes from the program (instructions, impact, bounty eligibility). */
  notes: string[];
  warnings: string[];
}

interface Target {
  target: string;
  type: string;
  inScope: boolean;
  note?: string;
}

const WEB_TYPES = /^(url|wildcard|domain|api|website|web(site|[-_ ]?application)?|ip_address|ip|cidr|other_web|webapp|web-application|api_testing)$/i;
const NOT_WEB = /(android|ios|apple|google_play|mobile|executable|source_code|hardware|smart_contract|other_apk|other_ipa|windows|testflight|ai_model|desktop|binary)/i;

/** A platform target as a wizard line (host, *.wildcard, host:port, or URL with a path), or null. */
export function scopeLine(raw: string): string | null {
  let t = raw.trim().replace(/^["']|["']$/g, '');
  if (!t || /\s/.test(t)) return null;
  // https://example.com/* → https://example.com/ ; example.com/* → example.com
  t = t.replace(/\/\*+$/, '/').replace(/\*+$/, (m) => (t.endsWith(`.${m}`) ? m : ''));
  if (/^https?:\/\//i.test(t)) {
    try {
      const u = new URL(t.replace('://*.', '://wildcard-placeholder.'));
      const host = u.host.replace('wildcard-placeholder.', '*.');
      const path = u.pathname === '/' ? '' : u.pathname;
      return path ? `${u.protocol}//${host}${path}` : host;
    } catch {
      return null;
    }
  }
  const [hostPart, ...rest] = t.split('/');
  if (!/^(\*\.)?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:\d{1,5})?$/i.test(hostPart!) && !/^\d{1,3}(\.\d{1,3}){3}(\/\d{1,2})?$/.test(t)) return null;
  return rest.length && rest.join('/') ? `https://${hostPart}/${rest.join('/')}` : hostPart!.toLowerCase();
}

function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim()));
}

const truthy = (v: unknown) => v === true || /^(true|yes|1)$/i.test(String(v ?? ''));
const str = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');

function fromHackerOneCsv(text: string): { targets: Target[]; name: string } | null {
  const rows = csvRows(text);
  const head = rows[0]?.map((h) => h.trim().toLowerCase());
  if (!head || !head.includes('identifier') || !head.includes('asset_type')) return null;
  const col = (r: string[], name: string) => r[head.indexOf(name)] ?? '';
  const targets = rows.slice(1).map((r) => ({
    target: col(r, 'identifier'),
    type: col(r, 'asset_type'),
    inScope: head.includes('eligible_for_submission') ? truthy(col(r, 'eligible_for_submission')) : true,
    note: [col(r, 'instruction'), head.includes('eligible_for_bounty') && !truthy(col(r, 'eligible_for_bounty')) ? 'no bounty' : '', col(r, 'max_severity') ? `max severity ${col(r, 'max_severity')}` : ''].filter(Boolean).join(' · '),
  }));
  return { targets, name: '' };
}

function listOf(v: unknown): Record<string, unknown>[] {
  return Array.isArray(v) ? (v.filter((x) => x && typeof x === 'object') as Record<string, unknown>[]) : [];
}

function fromJson(doc: unknown): { platform: ScopePlatform; name: string; url: string | null; targets: Target[] } | null {
  // HackerOne API: { data: [ { attributes: { asset_identifier, asset_type, eligible_for_submission } } ] }
  if (doc && typeof doc === 'object' && Array.isArray((doc as { data?: unknown }).data)) {
    const items = listOf((doc as { data: unknown[] }).data).map((d) => (d['attributes'] ?? d) as Record<string, unknown>);
    if (items.some((a) => 'asset_identifier' in a)) {
      return {
        platform: 'hackerone',
        name: '',
        url: null,
        targets: items.map((a) => ({ target: str(a['asset_identifier']), type: str(a['asset_type']), inScope: a['eligible_for_submission'] === undefined ? true : truthy(a['eligible_for_submission']), note: str(a['instruction']) })),
      };
    }
  }
  const p = (Array.isArray(doc) ? doc[0] : doc) as Record<string, unknown> | undefined;
  if (!p || typeof p !== 'object' || !p['targets'] || typeof p['targets'] !== 'object') return null;
  const t = p['targets'] as Record<string, unknown>;
  const both = [...listOf(t['in_scope']).map((x) => ({ x, inScope: true })), ...listOf(t['out_of_scope']).map((x) => ({ x, inScope: false }))];
  const first = both[0]?.x ?? {};
  let platform: ScopePlatform = 'unknown';
  if ('asset_identifier' in first) platform = 'hackerone';
  else if ('endpoint' in first || 'company_handle' in p) platform = 'intigriti';
  else if ('uri' in first || ('target' in first && 'name' in first && String(p['url'] ?? '').includes('bugcrowd'))) platform = 'bugcrowd';
  else if (String(p['url'] ?? '').includes('federacy')) platform = 'federacy';
  else if ('target' in first) platform = String(p['url'] ?? '').includes('bugcrowd') ? 'bugcrowd' : 'yeswehack';
  const targets = both.map(({ x, inScope }) => {
    const target = str(x['asset_identifier']) || str(x['endpoint']) || str(x['target']) || str(x['uri']);
    return {
      target,
      type: str(x['asset_type']) || str(x['type']) || (/^https?:|\./.test(target) ? 'url' : 'other'),
      inScope: inScope && (x['eligible_for_submission'] === undefined || truthy(x['eligible_for_submission'])),
      note: [str(x['instruction']), str(x['description']), str(x['impact'])].filter(Boolean).join(' · '),
    };
  });
  return { platform, name: str(p['name']), url: str(p['url']) || null, targets };
}

export function parsePlatformScope(text: string): PlatformScope {
  const input = text.trim().slice(0, 2_000_000);
  let parsed: { platform: ScopePlatform; name: string; url: string | null; targets: Target[] } | null = null;
  if (input.startsWith('{') || input.startsWith('[')) {
    try {
      parsed = fromJson(JSON.parse(input));
    } catch {
      throw new Error('This looks like JSON but does not parse');
    }
  } else {
    const csv = fromHackerOneCsv(input);
    if (csv) parsed = { platform: 'hackerone', name: '', url: null, targets: csv.targets };
  }
  if (!parsed) throw new Error('Not a format ScopeLace knows: paste HackerOne’s scope CSV, the HackerOne API scope JSON, or one program from bounty-targets-data');
  const out: PlatformScope = { platform: parsed.platform, name: parsed.name, url: parsed.url, include: [], exclude: [], skipped: [], notes: [], warnings: [] };
  for (const t of parsed.targets) {
    if (!t.target) continue;
    const web = WEB_TYPES.test(t.type) || (!NOT_WEB.test(t.type) && /^(https?:\/\/|\*\.|[a-z0-9-]+\.[a-z])/i.test(t.target));
    if (!web || NOT_WEB.test(t.type)) {
      out.skipped.push({ target: t.target.slice(0, 200), type: t.type, inScope: t.inScope });
      continue;
    }
    // A comma-separated cell ("a.com, b.com") is several targets.
    for (const piece of t.target.split(/[,\s]+/).filter(Boolean)) {
      const line = scopeLine(piece);
      if (!line) {
        out.warnings.push(`Could not read "${piece.slice(0, 120)}" as a host or URL: add it by hand if it matters.`);
        continue;
      }
      (t.inScope ? out.include : out.exclude).push(line);
      if (t.note) out.notes.push(`${line}: ${t.note.replace(/\s+/g, ' ').slice(0, 300)}`);
    }
  }
  out.include = [...new Set(out.include)];
  out.exclude = [...new Set(out.exclude)];
  if (out.include.length === 0) out.warnings.push('No web target in scope was found.');
  return out;
}
