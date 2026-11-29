import { z } from 'zod';
import type { HarEntry } from '../har/schema.ts';

/**
 * Capture filters: in-scope traffic that is rarely worth keeping. Like a
 * proxy's scope and filter presets, they keep the inventory about the
 * application instead of its images and analytics beacons. JavaScript and
 * HTML are never filtered: they map the surface and can carry secrets.
 */

export const NOISE_KINDS = ['static', 'telemetry', 'preflight'] as const;
export type NoiseKind = (typeof NOISE_KINDS)[number];

export const NOISE_LABEL: Record<NoiseKind, string> = {
  static: 'Images, fonts, stylesheets and media',
  telemetry: 'Analytics, tag managers and monitoring beacons',
  preflight: 'CORS preflight (OPTIONS) requests',
};

export const CaptureFilters = z.strictObject({
  /** Noise kinds to skip on import; they are counted, not stored. */
  skip: z.array(z.enum(NOISE_KINDS)).max(NOISE_KINDS.length).default([]),
});
export type CaptureFilters = z.infer<typeof CaptureFilters>;

/** What new programs start with: static files and telemetry skipped, preflights kept. */
export const DEFAULT_CAPTURE: CaptureFilters = { skip: ['static', 'telemetry'] };

const STATIC_EXT = /\.(png|jpe?g|gif|webp|avif|ico|bmp|svg|woff2?|ttf|otf|eot|css|mp4|webm|mp3|ogg|wav|m4a|mov)$/i;
const STATIC_MIME = /^(image|font|audio|video)\/|^text\/css\b|^application\/(font|x-font|vnd\.ms-fontobject)/i;

/** Hosts whose only job is analytics or monitoring (matched with their subdomains). */
export const TELEMETRY_HOSTS = [
  'google-analytics.com',
  'analytics.google.com',
  'googletagmanager.com',
  'doubleclick.net',
  'googlesyndication.com',
  'stats.g.doubleclick.net',
  'connect.facebook.net',
  'segment.io',
  'segment.com',
  'mixpanel.com',
  'amplitude.com',
  'hotjar.com',
  'hotjar.io',
  'clarity.ms',
  'fullstory.com',
  'heap.io',
  'heapanalytics.com',
  'nr-data.net',
  'browser-intake-datadoghq.com',
  'browser-intake-datadoghq.eu',
  'plausible.io',
  'cloudflareinsights.com',
];
/** Telemetry paths on any host (first-party collectors). */
const TELEMETRY_PATH = /^\/(collect|g\/collect|j\/collect|beacon|_vercel\/insights|cdn-cgi\/rum)(\/|$)/i;

const headerOf = (hs: { name: string; value: string }[], n: string) => hs.find((h) => h.name.toLowerCase() === n)?.value;

/** The noise kind of one request, or null when it is application traffic. */
export function noiseKind(entry: Pick<HarEntry, 'request' | 'response'>): NoiseKind | null {
  let u: URL;
  try {
    u = new URL(entry.request.url);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  if (TELEMETRY_HOSTS.some((t) => host === t || host.endsWith(`.${t}`)) || TELEMETRY_PATH.test(u.pathname)) return 'telemetry';
  const method = entry.request.method.toUpperCase();
  if (method === 'OPTIONS' && headerOf(entry.request.headers, 'access-control-request-method')) return 'preflight';
  if (method !== 'GET' && method !== 'HEAD') return null;
  const mime = entry.response.content?.mimeType ?? headerOf(entry.response.headers, 'content-type') ?? '';
  if (/javascript|html|json|xml/i.test(mime)) return null;
  if (STATIC_MIME.test(mime) || STATIC_EXT.test(u.pathname)) return 'static';
  return null;
}

/** The kind to skip for this request under these filters, or null to keep it. */
export function filteredAs(entry: Pick<HarEntry, 'request' | 'response'>, filters: CaptureFilters | undefined): NoiseKind | null {
  if (!filters || filters.skip.length === 0) return null;
  const k = noiseKind(entry);
  return k && filters.skip.includes(k) ? k : null;
}
