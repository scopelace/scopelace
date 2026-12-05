/** Typed client for the local API. Writes carry the header the API requires. */

export interface Program {
  id: string;
  name: string;
  scope: Scope;
  createdAt: string;
  updatedAt: string;
  /** A demo lab: Missions and the Scorecard show in the sidebar. */
  lab?: boolean;
}
export type ProgramFocus = 'security' | 'qa' | 'both';
export interface ScopeRule {
  kind: 'include' | 'exclude';
  host: string;
  paths?: string[];
  schemes?: string[];
  ports?: number[];
  note?: string;
}
export interface Scope {
  id: string;
  name: string;
  authorization: { source: string; confirmedBy: string; confirmedAt: string; expiresAt?: string; allowsActiveTesting: boolean };
  rules: ScopeRule[];
  killSwitch: boolean;
  /** Scope not decided yet: hosts are listed by name, nothing is stored until you add them. */
  discovery?: boolean;
  /** Who works on the program; security research when absent. */
  focus?: ProgramFocus;
  testing?: TestingRules;
  capture?: { skip: NoiseKind[] };
  /** Automatic analysis by the local models; each on when absent. */
  analysis?: Partial<Record<AnalysisSwitch, boolean>>;
}
export type AnalysisSwitch = 'newEndpoints' | 'highMatches' | 'events';
export type NoiseKind = 'static' | 'telemetry' | 'preflight';
/** The program's rules for researchers' requests. */
export interface TestingRules {
  requiredHeaders: { name: string; value: string }[];
  userAgent?: string;
  maxRequestsPerSecond?: number;
  notes?: string;
}
export interface TestingCheck {
  rules: TestingRules | null;
  checked: number;
  failing: number;
  headers: { name: string; expected: string; missing: number; wrongValue: number; example: string | null }[];
}
export interface Stats {
  exchanges: number;
  endpoints: number;
  imports: number;
  hosts: { host: string; count: number }[];
  methods: Record<string, number>;
  statusClasses: Record<string, number>;
  refused: { total: number; byHost: Record<string, number>; byReason: Record<string, number> };
  lastSeenAt: string | null;
  /** Requests over time (at most 48 buckets of bucketMs each), with error answers. */
  activity?: { bucketMs: number; buckets: { at: string; count: number; errors: number }[] };
}
export type VitalKey = 'requests' | 'errors' | 'authFail' | 'latencyMs' | 'endpoints' | 'ideas' | 'confirmed' | 'tested' | 'refused';
export type VitalsWindow = '24h' | '7d' | '30d';
export interface Vitals { window: VitalsWindow; bucketMs: number; buckets: ({ at: string } & Record<VitalKey, number | null>)[]; totals: Record<VitalKey, number | null>; previous: Record<VitalKey, number | null> }
export interface FeedItem { at: string; who: string; kind: string; text: string; link?: string }
export interface Feed { me: string; items: FeedItem[]; people: { name: string; testing: number; tested: number; confirmed: number }[] }
export interface Progress { endpoints: number; review: Record<'untested' | 'testing' | 'tested' | 'skip', number>; findings: { ideas: number; checking: number; confirmed: number; refuted: number; reported: number; accepted: number; fixed: number; severity: Record<string, number> } }
export interface Pulse { window: '5m' | '1h' | '24h'; bucketMs: number; now: string; points: { at: string; requests: number; errors: number; refused: number }[] }
export interface Endpoint {
  id: string;
  method: string;
  host: string;
  pathTemplate: string;
  hitCount: number;
  statuses: number[];
  queryParams: string[];
  bodyParams: string[];
  firstSeenAt: string;
  lastSeenAt: string;
}
export interface ExchangeRow {
  id: string;
  endpointId: string;
  method: string;
  url: string;
  host: string;
  path: string;
  status: number;
  mimeType: string | null;
  startedAt: string;
  /** The adapter the request came through, and the file or sync it was read from. */
  source: string;
  sourceFile: string;
  /** Null when the source gives no verified time; startedAt may then be the import moment. */
  capturedAt: string | null;
  importedAt: string;
  durationMs: number;
  requestBytes: number;
  responseBytes: number;
  /** WebSocket frames stored with this upgrade request. */
  wsMessages?: number;
}
export interface NameValue { name: string; value: string }
export interface HarEntry {
  request: { method: string; url: string; httpVersion?: string; headers: NameValue[]; postData?: { mimeType: string; text?: string } };
  response: { status: number; statusText?: string; headers: NameValue[]; content: { mimeType?: string; text?: string; size?: number } };
  _scopelaceTruncated?: boolean;
}
export interface Exchange extends ExchangeRow { entry: HarEntry }
export interface ImportRun {
  id: string;
  adapter: string;
  fileName: string;
  status: string;
  totalEntries: number;
  keptEntries: number;
  duplicateEntries: number;
  refusedEntries: number;
  error: string | null;
  startedAt: string;
}
export interface ImportSummary {
  importRunId: string | null;
  dryRun: boolean;
  adapter: string;
  fileName: string;
  totalEntries: number;
  kept: number;
  duplicates: number;
  refused: { total: number; byReason: Record<string, number>; byHost: Record<string, number> };
  filtered?: { total: number; byKind: Record<string, number> };
  endpoints: { touched: number; new: number };
  findings?: { total: number; added: number; outOfScope: number; repeats: number; noEndpoint: number };
  leads?: { total: number; added: number; repeats: number; outOfScope: number; byKind: Record<string, number> };
}
export interface AuditEvent {
  id: string;
  at: string;
  actor: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  detail: unknown;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly issues: { path: string; message: string }[] = [],
    /** Character position of a mistake in a traffic query. */
    readonly at?: number,
  ) {
    super(message);
  }
}

/** The person closed the password prompt: nothing went wrong, nothing changed. Shown as a quiet note. */
export class CancelledError extends ApiError {
  readonly cancelled = true;
  constructor() {
    super(403, 'Nothing changed: the password prompt was closed.');
  }
}

export const SIGNED_OUT_EVENT = 'scopelace:signed-out';

/**
 * Step-up: when the API answers 403 STEP_UP_REQUIRED, the dashboard asks for
 * the password (the StepUpHost dialog registers itself here) and retries once.
 */
type StepUpHandler = (action: string) => Promise<boolean>;
let stepUpHandler: StepUpHandler | null = null;
export function setStepUpHandler(h: StepUpHandler | null) {
  stepUpHandler = h;
}

async function call<T>(path: string, init: RequestInit = {}, retried = false): Promise<T> {
  const write = init.method && init.method !== 'GET';
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { ...(write && { 'X-ScopeLace-Client': '1' }), ...init.headers },
  });
  const text = await res.text();
  const body = text ? (JSON.parse(text) as unknown) : undefined;
  if (!res.ok) {
    const b = (body ?? {}) as { message?: string | string[]; issues?: { path: string; message: string }[] };
    const message = Array.isArray(b.message) ? b.message.join('; ') : (b.message ?? res.statusText);
    const b2 = (body ?? {}) as { code?: string; action?: string };
    if (res.status === 403 && b2.code === 'STEP_UP_REQUIRED' && !retried && stepUpHandler) {
      if (await stepUpHandler(b2.action ?? 'continue')) return call<T>(path, init, true);
      throw new CancelledError();
    }
    // A lapsed session anywhere sends the whole app back to the sign-in screen.
    if (res.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
    throw new ApiError(res.status, message, b.issues, typeof (b as { at?: unknown }).at === 'number' ? (b as { at: number }).at : undefined);
  }
  return body as T;
}

const qs = (params: Record<string, string | number | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

export const api = {
  /** Plain text for a bug report, cleaned on the server. */
  systemDetails: () => call<{ text: string }>('/system/details'),
  systemChecks: () => call<{ checks: { id: string; label: string; ok: boolean | null; detail: string }[] }>('/system/checks'),
  health: () => call<{ status: string }>('/health'),
  programs: () => call<Program[]>('/programs'),
  createProgram: (scope: unknown) =>
    call<Program>('/programs', { method: 'POST', body: JSON.stringify(scope), headers: { 'Content-Type': 'application/json' } }),
  updateScope: (id: string, scope: unknown) => call<Program>(`/programs/${id}/scope`, json('PUT', scope)),
  setFocus: (id: string, focus: ProgramFocus) => call<Program>(`/programs/${id}/focus`, json('PUT', { focus })),
  setAnalysis: (id: string, patch: Partial<Record<AnalysisSwitch, boolean>>) => call<Program>(`/programs/${id}/analysis`, json('PUT', patch)),
  testingCheck: (id: string) => call<TestingCheck>(`/programs/${id}/testing-check`),
  scopeSuggestions: (id: string) => call<ScopeSuggestion[]>(`/programs/${id}/scope-suggestions`),
  report: (id: string) => call<Report>(`/programs/${id}/report`),
  submission: (id: string, hypothesisId: string, platform: string) => call<{ platform: string; markdown: string }>(`/programs/${id}/report/submission/${hypothesisId}?platform=${platform}`),
  snippets: (id: string, hypothesisId: string) => call<FindingSnippets>(`/programs/${id}/report/snippets/${hypothesisId}`),
  draftVersions: (id: string, key: string, platform: string) => call<{ id: string; title: string; body: string; createdAt: string }[]>(`/programs/${id}/report/drafts/${key}/versions?platform=${platform}`),
  draft: (id: string, key: string, platform: string) => call<ReportDraft>(`/programs/${id}/report/drafts/${key}?platform=${platform}`),
  saveDraft: (id: string, key: string, platform: string, title: string, body: string) => call<ReportDraft>(`/programs/${id}/report/drafts/${key}?platform=${platform}`, json('PUT', { title, body })),
  resetDraft: (id: string, key: string, platform: string) => call<ReportDraft>(`/programs/${id}/report/drafts/${key}?platform=${platform}`, { method: 'DELETE' }),
  reportExported: (id: string, format: 'markdown' | 'print') => call<{ ok: boolean }>(`/programs/${id}/report/exported?format=${format}`, json('POST', {})),
  setKillSwitch: (id: string, on: boolean) =>
    call<Program>(`/programs/${id}/kill-switch`, { method: 'POST', body: JSON.stringify({ on }), headers: { 'Content-Type': 'application/json' } }),
  stats: (id: string) => call<Stats>(`/programs/${id}/stats`),
  /** The heartbeat: requests, errors and refused requests as they arrive, in 60 buckets. */
  contract: (id: string) => call<ContractReport>(`/programs/${id}/contract`),
  contractReview: (id: string, body: { opKey: string; at: string; problem: string; state: ContractDecision | null }) => call<{ ok: boolean }>(`/programs/${id}/contract/review`, json('PUT', body)),
  trafficNotes: (id: string) => call<{ id: string; tone: 'info' | 'warn' | 'good'; text: string; to?: string }[]>(`/programs/${id}/stats/insights`),
  pulse: (id: string, window: '5m' | '1h' | '24h') => call<Pulse>(`/programs/${id}/stats/pulse?window=${window}`),
  /** Overview's vitals: nine signals over a day, week or month, with the window before. */
  vitals: (id: string, window: VitalsWindow) => call<Vitals>(`/programs/${id}/stats/vitals?window=${window}`),
  /** Who did what on this program, newest first, and one row per person. */
  progress: (id: string) => call<Progress>(`/programs/${id}/stats/progress`),
  feed: (id: string) => call<Feed>(`/programs/${id}/stats/feed`),
  endpoints: (id: string) => call<Endpoint[]>(`/programs/${id}/endpoints`),
  trafficSources: (id: string) => call<{ source: string; requests: number; withoutCaptureTime: number }[]>(`/programs/${id}/traffic-sources`),
  exchanges: (id: string, f: { host?: string; method?: string; status?: string; q?: string; endpointId?: string; take?: number; ws?: string; source?: string; from?: string; to?: string }) =>
    call<ExchangeRow[]>(`/programs/${id}/exchanges${qs(f)}`),
  searchExchanges: (id: string, query: string, take = 200) =>
    call<{ rows: ExchangeRow[]; scanned: number; total: number; complete: boolean }>(`/programs/${id}/exchanges/search?query=${encodeURIComponent(query)}&take=${take}`),
  exchange: (id: string, exchangeId: string) => call<Exchange>(`/programs/${id}/exchanges/${exchangeId}`),
  imports: (id: string) => call<ImportRun[]>(`/programs/${id}/imports`),
  importFile: (id: string, file: File, dryRun: boolean) => {
    const form = new FormData();
    form.append('file', file);
    return call<ImportSummary>(`/programs/${id}/imports${dryRun ? '?dryRun=true' : ''}`, { method: 'POST', body: form });
  },
  audit: () => call<AuditEvent[]>('/audit?take=200'),
  surface: (id: string) => call<Surface>(`/programs/${id}/graph/surface`),
};

export interface SurfaceEndpoint {
  id: string;
  method: string;
  host: string;
  pathTemplate: string;
  hitCount: number;
  statuses: number[];
}
export interface Surface {
  program: { id: string; name: string };
  endpoints: SurfaceEndpoint[];
  refusedHosts: { host: string; count: number }[];
}
export type EdgeKind = 'issues' | 'same-credential' | 'shares-id';
export interface RelationEdge { source: string; target: string; kind: EdgeKind; evidence: string[] }
export interface Flow { fingerprint: string; kind: string; steps: { endpointId: string; at: string; count: number }[] }
export interface TokenFlow { kind: string; issuers: string[]; tokens: number; fingerprints: string[]; users?: string[]; usedBy: { endpointId: string; requests: number }[]; first: string; last: string }
export interface Relations { edges: RelationEdge[]; flows: Flow[]; tokenFlows?: TokenFlow[]; widelyShared?: { fingerprint: string; kind: string; endpoints: number }[] }
export interface EndpointRef { id: string; method: string; host: string; pathTemplate: string }
export interface CaseFile {
  endpoint: Endpoint;
  recent: ExchangeRow[];
  related: { kind: EdgeKind; direction: 'issues-to' | 'issued-by' | 'with'; evidence: string[]; endpoint: EndpointRef }[];
  flows: Flow[];
  endpoints: Record<string, EndpointRef>;
}

export type Liveness = 'http' | 'open' | 'resolves' | 'dangling' | 'dead' | 'unchecked';
export interface HostRow { host: string; domain: string; inScope: boolean; endpoints: number; requests: number; ports: string[]; stack: string[]; tls: string[]; sources: string[]; leads: number; alive: Liveness }

export const graphApi = {
  hosts: (id: string) => call<HostRow[]>(`/programs/${id}/graph/hosts`),
  surface: (id: string) => call<Surface>(`/programs/${id}/graph/surface`),
  relations: (id: string) => call<Relations>(`/programs/${id}/graph/relations`),
  caseFile: (id: string, endpointId: string) => call<CaseFile>(`/programs/${id}/endpoints/${endpointId}/case`),
};

export type AiTask = 'triage' | 'deep' | 'second-opinion';
export interface AiStatus {
  ollama: { url: string; api?: 'ollama' | 'openai'; reachable: boolean; hasKey?: boolean; error?: string };
  installed: string[];
  roles: { role: string; model: string; installed: boolean; optional?: boolean }[];
  queue: Record<string, number>;
  worker: boolean;
  cloud: string;
  hardware?: { totalGb: number; freeGb: number; platform: string; arch: string; unifiedMemory: boolean };
}
export interface ModelServer {
  api: 'ollama' | 'openai';
  url: string;
  models: { triage: string; deep: string; secondOpinion: string };
}
export interface AiJob {
  id: string;
  task: AiTask;
  model: string;
  reason: string;
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  latencyMs: number | null;
  error: string | null;
  createdAt: string;
  endpoint: { method: string; host: string; pathTemplate: string };
  endpointId: string;
}
export type HypothesisStatus = 'unverified' | 'confirmed' | 'refuted';
export interface Hypothesis {
  id: string;
  endpointId: string;
  /** Teammate handle when the finding came from a merged file. */
  author?: string | null;
  /** Who on the team handles it (team name); null = anyone. */
  assignee?: string | null;
  assignedAt?: string | null;
  source: 'ai' | 'manual' | 'tool' | 'module';
  model: string | null;
  title: string;
  rationale: string;
  confidence: number;
  verifySteps: string[];
  status: HypothesisStatus;
  severity: string | null;
  notes: string | null;
  cvss: string | null;
  cvssScore: number | null;
  cwe: string | null;
  /** Bug-ticket fields: what should happen, what happens instead. */
  expected?: string | null;
  actual?: string | null;
  /** After confirmation: open (null), fixed by dev, verified by a retest, reopened. */
  defectState?: DefectState | null;
  fixedIn?: string | null;
  verifiedIn?: string | null;
  reopenCount?: number;
  createdAt: string;
  decidedAt: string | null;
  checkingAt?: string | null;
  reportedAt?: string | null;
  /** Where it was submitted and what came of it (bounty tracker). */
  submission?: Submission | null;
  /** Unverified idea listed in the report as a plausible risk. */
  plausible?: boolean;
  /** Model ideas: how much of what the idea quotes was found in the captured traffic. */
  strength?: 'strong' | 'some' | 'limited' | null;
  grounding?: { observed: { text: string; found: boolean }[]; unknown: string[]; ifSafe: string | null; ifNot: string | null; exampleIds: string[]; modelSeverity?: 'critical' | 'high' | 'medium' | 'low' | null } | null;
  feedback?: 'useful' | 'not-useful' | null;
  feedbackReason?: string | null;
  endpoint: EndpointRef;
}
const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });

export const aiApi = {
  status: () => call<AiStatus>('/ai/status'),
  testServer: (api: ModelServer['api'], url: string, apiKey?: string) => call<{ ok: boolean; models: string[]; error?: string }>('/ai/server/test', json('POST', { api, url, ...(apiKey && { apiKey }) })),
  setServer: (s: ModelServer & { apiKey?: string }) => call<AiStatus>('/ai/server', json('PUT', s)),
  enqueue: (programId: string, task: AiTask, endpointIds?: string[], model?: string) =>
    call<{ queued: number; model: string; reason: string }>(`/programs/${programId}/ai/jobs`, json('POST', { task, ...(endpointIds && { endpointIds }), ...(model && { model }) })),
  jobs: (programId: string) => call<AiJob[]>(`/programs/${programId}/ai/jobs`),
  labTest: (programId: string, model: string) => call<{ queued: number; model: string }>(`/programs/${programId}/ai/lab-test`, json('POST', { model })),
  cancel: (jobId: string) => call<unknown>(`/ai/jobs/${jobId}/cancel`, { method: 'POST' }),
  retry: (jobId: string) => call<unknown>(`/ai/jobs/${jobId}/retry`, { method: 'POST' }),
  hypotheses: (programId: string) => call<Hypothesis[]>(`/programs/${programId}/hypotheses`),
  decide: (id: string, body: { status: HypothesisStatus; severity?: string; notes?: string }) => call<Hypothesis>(`/hypotheses/${id}/decision`, json('POST', body)),
  feedback: (id: string, verdict: 'useful' | 'not-useful' | null, reason?: string) => call<{ ok: boolean }>(`/hypotheses/${id}/feedback`, json('POST', { verdict, ...(reason && { reason }) })),
  modelScores: (programId?: string) => call<{ model: string; ideas: number; useful: number; notUseful: number; confirmed: number; refuted: number; dropped: number }[]>(`/ai/model-scores${programId ? `?programId=${programId}` : ''}`),
  createHypothesis: (programId: string, body: { endpointId: string; title: string; rationale: string; verify: string[] }) =>
    call<Hypothesis>(`/programs/${programId}/hypotheses`, json('POST', body)),
  handoffPreview: (programId: string, endpointId: string) => call<{ markdown: string }>(`/programs/${programId}/endpoints/${endpointId}/handoff`),
  handoffCopy: (programId: string, endpointId: string) => call<{ markdown: string }>(`/programs/${programId}/endpoints/${endpointId}/handoff`, json('POST', { confirm: true })),
};

export interface Scorecard {
  lab: string;
  bugs: { id: string; title: string; severity: string; class: string; endpoint: string; hint: string | null; endpointSeen: boolean; detected: boolean; confirmed: boolean; detectedBy: string[] }[];
  summary: { bugs: number; endpointsSeen: number; detected: number; confirmed: number; recall: number | null };
  models: { model: string; hypotheses: number; matched: number; refuted: number; precision: number | null }[];
  coverage: { expected: number; found: number; missing: string[]; unexpected: string[] };
}
export const scoreApi = {
  setKey: (programId: string, key: unknown) => call<{ lab: string; bugs: number }>(`/programs/${programId}/answer-key`, json('PUT', key)),
  card: (programId: string) => call<Scorecard>(`/programs/${programId}/scorecard`),
};

export interface CaidoStatus {
  endpoint: string;
  testedVersion: string;
  tokenSet: boolean;
  reachable: boolean;
  capability?: { compatible: boolean; missing: string[] };
  authorized?: boolean;
  version?: string;
  versionMatches?: boolean;
  error?: string;
}
export interface CaidoState {
  /** Set while a sync is reading. */
  running?: { read: number; kept: number }; cursor: string | null; watch: boolean; imported: number; lastSyncAt: string | null; lastError: string | null }
export interface RulePackRow {
  id: string;
  name: string;
  source: string;
  installed: number;
  enabled: number;
  matches: number;
  suggested: { reasons: string[]; hits: number } | null;
  rules: { ref: string; name: string; description: string; severity: string; installed: boolean; enabled: boolean; matches: number }[];
}
export interface JsFile {
  exchangeId: string;
  url: string;
  size: number;
  at: string;
  unseen: number;
  endpoints: { method: string; path: string; host: string | null; seen: boolean; inScope: boolean }[];
  hosts: { host: string; inScope: boolean }[];
  secrets: string[];
  sourceMap: string | null;
  keywords: string[];
  /** The bundle's name without its build hash; versions of one bundle share it. */
  bundle: string;
  versions: number;
  /** Routes this version names that the previous one did not, and the ones it dropped. */
  changes?: { since: string; previousUrl: string; added: { method: string; path: string; host: string | null }[]; removed: { method: string; path: string; host: string | null }[] };
}
export const jsApi = {
  files: (p: string) => call<JsFile[]>(`/programs/${p}/js-files`),
  declare: (p: string) => call<{ kept: number; duplicates: number }>(`/programs/${p}/js-files/declare`, json('POST', {})),
};
export interface ReportDraft {
  key: string;
  platform: string;
  title: string;
  body: string;
  edited: boolean;
  updatedAt: string | null;
  generated: { title: string; body: string };
  fields: { label: string; value: string }[];
  checks: { level: 'block' | 'warn'; text: string }[];
}
export interface ReaderDef {
  id: string;
  name: string;
  format: 'jsonl' | 'json' | 'csv' | 'lines';
  recordsPath?: string;
  linePattern?: string;
  detect: { fileName?: string; keys?: string[]; contains?: string; columns?: string[] };
  produces: 'finding' | 'lead' | 'traffic';
  leadKind?: string;
  map: { url?: string; host?: string; port?: string; method?: string; status?: string; title?: string; severity?: string; ruleId?: string; detail?: string; evidence?: string[] };
  defaultSeverity?: string;
  severityMap?: Record<string, string>;
}
export interface ReaderTest {
  matches: boolean;
  counts: { traffic: number; findings: number; leads: number };
  preview: { traffic: { method: string; url: string; status: number }[]; findings: { title: string; severity: string; url: string }[]; leads: { title: string; severity: string; location: string; kind: string }[] };
}
export const readersApi = {
  list: () => call<{ builtIn: { id: string; label: string; gives: string }[]; custom: { id: string; name: string; enabled: boolean; definition: ReaderDef; updatedAt: string }[] }>('/readers'),
  test: (definition: ReaderDef, sample: string, fileName: string) => call<ReaderTest>('/readers/test', json('POST', { definition, sample, fileName })),
  /** The local model proposes a reader for a sample; nothing is saved. */
  suggest: (sample: string, fileName: string, name: string) => call<{ model: string; attempts: number; definition: ReaderDef; test: ReaderTest }>('/readers/suggest', json('POST', { sample, fileName, name })),
  save: (definition: ReaderDef) => call<unknown>('/readers', json('PUT', { definition })),
  setEnabled: (id: string, enabled: boolean) => call<unknown>(`/readers/${id}`, json('PATCH', { enabled })),
  remove: (id: string) => call<unknown>(`/readers/${id}`, { method: 'DELETE' }),
};
export interface OastPayloads { endpoint: EndpointRef; params: { param: string; tag: string; payloads: { label: string; value: string }[] }[] }
export interface Callback {
  id: string;
  title: string;
  severity: string;
  status: string;
  protocol: string;
  fullId: string;
  detail: string | null;
  evidence: string[];
  at: string;
  seen: number;
  tag: string | null;
  param: string | null;
  endpoint: EndpointRef | null;
  exchange: { id: string; url: string; at: string } | null;
}
export const oastApi = {
  payloads: (p: string, endpointId: string, domain: string) => call<OastPayloads>(`/programs/${p}/oast/payloads?endpointId=${encodeURIComponent(endpointId)}&domain=${encodeURIComponent(domain)}`),
  callbacks: (p: string) => call<Callback[]>(`/programs/${p}/callbacks`),
  finding: (p: string, id: string) => call<{ id: string }>(`/programs/${p}/callbacks/${id}/finding`, json('POST', {})),
};
export const openInApi = {
  /** exchangeId: the captured request this was edited from, so Caido's original can supply the real values. */
  /** account: a test account's id to open "as" that user, 'none' to keep the masks, omitted for the default account. */
  open: (p: string, tool: 'burp' | 'caido' | 'copy', raw: string, url: string, exchangeId?: string, name?: string, account?: string) =>
    call<{ tool: string; sessionId?: string; queued?: string; waiting?: number; name: string; raw?: string; restored?: number; stillMasked?: number; account?: string }>(`/programs/${p}/open-in`, json('POST', { tool, raw, url, ...(exchangeId && { exchangeId }), ...(name && { name }), ...(account && { account }) })),
};

export interface TestAccount { id: string; name: string; isDefault: boolean; updatedAt: string; headers: { name: string; shape: string }[] }
export const testAccountsApi = {
  list: (p: string) => call<TestAccount[]>(`/programs/${p}/test-accounts`),
  /** session: a request copied from your proxy, or its Cookie / Authorization lines. Omit to keep the stored one. */
  save: (p: string, body: { id?: string; name: string; session?: string; isDefault?: boolean }) => call<TestAccount>(`/programs/${p}/test-accounts`, json('PUT', body)),
  remove: (p: string, id: string) => call<unknown>(`/programs/${p}/test-accounts/${id}`, { method: 'DELETE' }),
};

/** Optional per program: real values of masked requests, kept aside for opening them in your proxy. */
export const sessionValuesApi = {
  forRequest: (p: string, exchangeId: string) => call<{ enabled: boolean; values: Record<string, string>; stillMasked: number }>(`/programs/${p}/exchanges/${exchangeId}/real-values`),
  get: (p: string) => call<{ enabled: boolean; kept: number }>(`/programs/${p}/session-values`),
  set: (p: string, enabled: boolean) => call<{ enabled: boolean; kept: number }>(`/programs/${p}/session-values`, json('PUT', { enabled })),
  clear: (p: string) => call<{ enabled: boolean; kept: number }>(`/programs/${p}/session-values`, { method: 'DELETE' }),
};

export interface ZapStatus { endpoint: string; testedVersion: string; keySet: boolean; reachable?: boolean; authorized?: boolean; version?: string; versionMatches?: boolean; messages?: number; error?: string }
export interface ZapState { lastId: number; watch: boolean; imported: number; lastSyncAt: string | null; lastError: string | null }
export const zapApi = {
  status: () => call<ZapStatus>('/zap/status'),
  setKey: (key: string) => call<unknown>('/zap/key', json('PUT', { key })),
  clearKey: () => call<unknown>('/zap/key', { method: 'DELETE' }),
  state: (programId: string) => call<ZapState | null>(`/programs/${programId}/zap`),
  sync: (programId: string) => call<{ fetched: number; kept: number; refused: number }>(`/programs/${programId}/zap/sync`, { method: 'POST' }),
  watch: (programId: string, on: boolean) => call<ZapState>(`/programs/${programId}/zap/watch`, json('POST', { on })),
};

export const caidoApi = {
  status: () => call<CaidoStatus>('/caido/status'),
  setToken: (token: string) => call<unknown>('/caido/token', json('PUT', { token })),
  clearToken: () => call<unknown>('/caido/token', { method: 'DELETE' }),
  state: (programId: string) => call<CaidoState | null>(`/programs/${programId}/caido`),
  sync: (programId: string) => call<{ fetched: number; summary: ImportSummary | null; tooLarge?: number; caughtUp?: boolean }>(`/programs/${programId}/caido/sync`, { method: 'POST' }),
  skipHistory: (programId: string) => call<CaidoState>(`/programs/${programId}/caido/skip-history`, { method: 'POST' }),
  watch: (programId: string, on: boolean) => call<CaidoState>(`/programs/${programId}/caido/watch`, json('POST', { on })),
  /** Reads Caido's history again from the start, so hosts just added to the scope get their earlier traffic. */
  rewind: (programId: string) => call<{ fetched: number; summary: ImportSummary | null }>(`/programs/${programId}/caido/rewind`, { method: 'POST' }),
};

export interface SurfaceDiff {
  declared: number;
  matched: number;
  documentedNotSeen: { id: string; method: string; host: string; pathTemplate: string; source: string; summary: string | null }[];
  seenNotDocumented: { id: string; method: string; host: string; pathTemplate: string; hitCount: number }[];
}
export const surfaceDiffApi = { get: (programId: string) => call<SurfaceDiff>(`/programs/${programId}/surface-diff`) };

export interface ModuleManifest { id: string; name: string; kind: 'passive' | 'active'; description: string; lesson: string; params?: { name: string; label: string; type: 'import-run' }[] }
export interface Operation { id: string; name: string; objective: string; status: 'active' | 'closed'; createdAt: string; closedAt: string | null; _count?: { runs: number } }
export interface Observation { severity: 'info' | 'low' | 'medium'; title: string; detail: string; host?: string; endpointId?: string; evidence: string[] }
export interface ModuleRun {
  id: string; moduleId: string; kind: string; status: string; createdAt: string; error: string | null; approvalNote: string | null;
  params: Record<string, unknown>;
  result: { observations: Observation[]; table?: { columns: string[]; rows: (string | number)[][] }; summary: string } | null;
}
export const opsApi = {
  modules: () => call<ModuleManifest[]>('/modules'),
  list: (programId: string) => call<Operation[]>(`/programs/${programId}/operations`),
  create: (programId: string, body: { name: string; objective: string }) => call<Operation>(`/programs/${programId}/operations`, json('POST', body)),
  get: (id: string) => call<Operation>(`/operations/${id}`),
  close: (id: string) => call<Operation>(`/operations/${id}/close`, { method: 'POST' }),
  runs: (id: string) => call<ModuleRun[]>(`/operations/${id}/runs`),
  run: (id: string, moduleId: string, params: Record<string, unknown> = {}) => call<ModuleRun>(`/operations/${id}/modules/${moduleId}/run`, json('POST', { params })),
  promote: (runId: string, index: number) => call<Hypothesis>(`/module-runs/${runId}/promote`, json('POST', { index })),
};

export interface AuthStatus { setupRequired: boolean; authenticated: boolean; username?: string }
export const authApi = {
  status: () => call<AuthStatus>('/auth/status'),
  setup: (username: string, password: string) => call<{ ok: true }>('/auth/setup', json('POST', { username, password })),
  login: (username: string, password: string) => call<{ ok: true }>('/auth/login', json('POST', { username, password })),
  logout: () => call<{ ok: true }>('/auth/logout', json('POST', {})),
  stepUp: (password: string, purpose: string) => call<{ ok: true; until: string }>('/auth/step-up', json('POST', { password, purpose })),
  changePassword: (current: string, next: string) => call<{ ok: true; otherSessionsEnded: number }>('/auth/password', json('POST', { current, next })),
};

export type NotificationLevel = 'info' | 'success' | 'warning' | 'error';
export interface AppNotification {
  id: string;
  programId: string | null;
  kind: string;
  level: NotificationLevel;
  title: string;
  body: string | null;
  link: string | null;
  createdAt: string;
  readAt: string | null;
}
export interface NotifySettings {
  ntfyEnabled: boolean;
  ntfyUrl: string | null;
  minLevel: NotificationLevel;
  includeProgramName: boolean;
  hasToken: boolean;
  delivered: number;
  lastDeliveryAt: string | null;
  lastError: string | null;
}
export const notificationsApi = {
  list: (programId: string, unread = false) => call<AppNotification[]>(`/notifications${qs({ programId, unread: unread ? 1 : undefined, limit: 100 })}`),
  unread: (programId: string) => call<{ count: number }>(`/notifications/unread-count${qs({ programId })}`),
  read: (id: string) => call<{ ok: true }>(`/notifications/${id}/read`, json('POST', {})),
  readAll: (programId: string) => call<{ count: number }>('/notifications/read-all', json('POST', { programId })),
  settings: () => call<NotifySettings>('/notify/settings'),
  updateSettings: (patch: Partial<Omit<NotifySettings, 'hasToken' | 'delivered' | 'lastDeliveryAt' | 'lastError'>> & { token?: string | null }) =>
    call<NotifySettings>('/notify/settings', json('PUT', patch)),
  test: () => call<{ ok: true }>('/notify/test', json('POST', {})),
};

export interface SystemStatus {
  version: string;
  /** How an AI client starts the read-only MCP server; null when the script is missing. */
  mcp?: { command: string; args: string[] } | null;
  runtime: { node: string; platform: string; arch: string };
  api: { host: string; port: number; dataDir: string; dbBytes: number | null };
  workers: { id: string; name: string; enabled: boolean; healthy: boolean; detail: string; resumesAfterRestart: boolean }[];
  connections: { name: string; target: string | null; scope: 'loopback' | 'internet'; enabled: boolean; reachable?: boolean; onApproval?: boolean; warning?: string }[];
  offline: boolean;
}
export const systemApi = {
  status: () => call<SystemStatus>('/system/status'),
  checkUpdate: () => call<{ current: string; latest: string | null; newer: boolean; page: string }>('/system/check-update', { method: 'POST' }),
};

export interface ClaudePreview { version: string | null; error?: string; bin: string; source: 'setting' | 'path' | 'standard-location' | 'not-found'; warning?: string; system: string; prompt: string; chars: number }
export const claudeApi = {
  preview: (programId: string, endpointId: string) => call<ClaudePreview>(`/programs/${programId}/endpoints/${endpointId}/claude`),
  send: (programId: string, endpointId: string) =>
    call<{ queued: number; jobId: string; model: string }>(`/programs/${programId}/endpoints/${endpointId}/claude`, json('POST', { confirm: true })),
};

export interface InboxState {
  folder: string;
  watch: boolean;
  imported: number;
  failed: number;
  lastScanAt: string | null;
  lastError: string | null;
  recent: { id: string; name: string; bytes: number; status: string; adapter: string | null; detail: Record<string, unknown> | null; createdAt: string }[];
  /** Files in the folder the drop folder does not read, and why. */
  notRead?: { name: string; reason: string }[];
}
export const inboxApi = {
  state: (programId: string) => call<InboxState>(`/programs/${programId}/inbox`),
  watch: (programId: string, on: boolean) => call<InboxState>(`/programs/${programId}/inbox/watch`, json('POST', { on })),
  scan: (programId: string) => call<InboxState & { results: { name: string; status: string }[] }>(`/programs/${programId}/inbox/scan`, json('POST', {})),
};

export type LeadKind = 'host' | 'service' | 'tls' | 'code' | 'secret' | 'parameter' | 'route' | 'callback' | 'cloud';
export type LeadStatus = 'open' | 'reviewing' | 'done' | 'dismissed';
export interface Lead {
  id: string;
  tool: string;
  source: string | null;
  kind: LeadKind;
  ruleId: string;
  title: string;
  severity: 'info' | 'low' | 'medium' | 'high' | 'critical';
  location: string;
  host: string | null;
  detail: string | null;
  evidence: string[];
  status: LeadStatus;
  note: string | null;
  seen: number;
  createdAt: string;
}
export interface LeadList { leads: Lead[]; counts: { open: number; total: number; byKind: Partial<Record<LeadKind, { open: number; total: number }>> } }

export type CheckRole = 'research' | 'qa';
export interface Check {
  key: string; role: CheckRole; kind: string; trigger: string; isNew: boolean; title: string;
  seen: string[]; why: string; unknown: string; next: string; ifSafe: string; ifNot: string;
  strength: 'strong' | 'some' | 'limited'; endpoints: EndpointRef[]; exampleIds: string[];
}
export type MuteReason = 'not-useful' | 'expected' | 'known' | 'false-alarm';
export interface CheckMute { id: string; kind: string; host: string; checkKey: string; reason: MuteReason; note: string | null; author: string | null; createdAt: string }
export const checksApi = {
  list: (id: string, role: CheckRole) => call<{ since: string | null; users: number; counts: { research: number; qa: number; new: number }; checks: Check[]; hidden: { check: Check; muteId: string }[]; mutes: CheckMute[] }>(`/programs/${id}/checks?role=${role}`),
  mute: (id: string, body: { kind: string; scope: 'check' | 'host' | 'everywhere'; checkKey?: string | undefined; host?: string | undefined; reason: MuteReason; note?: string | undefined }) => call<CheckMute>(`/programs/${id}/checks/mutes`, json('POST', body)),
  unmute: (id: string, muteId: string) => call<{ ok: true }>(`/programs/${id}/checks/mutes/${muteId}`, { method: 'DELETE' }),
  assertions: (id: string) => call<unknown>(`/programs/${id}/checks/assertions`),
};

export type RunFlag = 'rate-limited' | 'first-limit' | 'different-size' | 'different-status' | 'allowed-where-refused';
export interface RunRow { id: string; n: number; at: string; value: string; status: number; length: number; ms: number; flags: RunFlag[] }
export interface Run { key: string; endpointId: string; endpoint: EndpointRef; start: string; end: string; count: number; varies: string[]; statuses: Record<string, number>; summary: string[]; rows: RunRow[]; truncated: boolean }
export const runsApi = { list: (id: string, endpointId?: string) => call<Run[]>(`/programs/${id}/runs${endpointId ? `?endpointId=${endpointId}` : ''}`) };

export const leadsApi = {
  list: (programId: string, q: { kind?: string; status?: string } = {}) => {
    const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]).toString();
    return call<LeadList>(`/programs/${programId}/leads${qs ? `?${qs}` : ''}`);
  },
  update: (programId: string, id: string, body: { status?: LeadStatus; note?: string | null }) => call<Lead>(`/programs/${programId}/leads/${id}`, json('PATCH', body)),
};

export type CoverageStatus = 'todo' | 'doing' | 'done' | 'na';
export interface CoverageItem {
  id: string;
  phase: string;
  title: string;
  why: string;
  how: string;
  tools: string[];
  ref: string | null;
  /** OWASP ASVS 5.0 chapters this item gives evidence for, e.g. ["V8"]. */
  asvs?: string[];
  signal: { met: boolean; text: string };
  status: CoverageStatus;
  note: string | null;
  updatedAt: string | null;
}
export interface Coverage { focus?: ProgramFocus; phases: string[]; items: CoverageItem[]; progress: { done: number; total: number; percent: number }; currentPhase: string }

export interface Today {
  since: string;
  requests: number;
  endpointsTested: number;
  cases: { passed: number; failed: number; blocked: number; skipped: number };
  defectsLogged: { id: string; title: string; severity: string }[];
  verified: number;
  reopenedToday: number;
  open: { total: number; bySeverity: Record<string, number>; top: { id: string; title: string; severity: string; state: string }[] };
  waitingRetest: { id: string; title: string; fixedIn: string | null }[];
}
export const todayApi = {
  get: (programId: string, since: string) => call<Today>(`/programs/${programId}/today?since=${encodeURIComponent(since)}`),
};

export const coverageApi = {
  get: (programId: string) => call<Coverage>(`/programs/${programId}/coverage`),
  firstSteps: (programId: string) => call<{ focus: ProgramFocus; steps: { id: string; title: string; how: string; to: string; done: boolean }[] }>(`/programs/${programId}/coverage/first-steps`),
  set: (programId: string, itemId: string, body: { status?: CoverageStatus; note?: string | null }) => call<unknown>(`/programs/${programId}/coverage/${itemId}`, json('PUT', body)),
};

export interface ScopeSuggestion { host: string; domain: string; thirdParty: boolean; refused: number; imports: number; lastSeen: string; sources: string[] }


export type TestResult = 'passed' | 'failed' | 'blocked' | 'in-progress' | 'skipped' | 'not-run';
export interface ReportFinding { id: string; retest: { verdict: RetestVerdict; reason: string; at: string | null } | null; cvssScore?: number | null; n: number; title: string; severity: string; endpoint: string; origin: string; description: string; steps: string[]; expected?: string; actual?: string; state?: DefectState; fixedIn?: string | null; verifiedIn?: string | null; reopenCount?: number; evidence: string; decidedAt: string | null; fix?: string; background?: string; confidence?: 'certain' | 'firm'; poc: { blocks: PocBlock[]; comparison: string[] }; attachments: { id: string; name: string; mime: string }[]; evidenceLevel: 'demonstrated' | 'confirmed'; stepsFrom: 'captures' | 'written' }
/** Pieces of one confirmed finding the editor's / commands insert. */
export interface FindingSnippets { title: string; section: string; steps: string; request: string; differs: string; fix: string; cvss: string; evidence: string }
export interface Report {
  program: { id: string; name: string; authorizationSource: string; confirmedBy: string; expiresAt: string | null; rules: { kind: string; target: string; note?: string }[] };
  generatedAt: string;
  version: string;
  period: { from: string | null; to: string | null };
  summary: { confirmed: number; bySeverity: Record<string, number>; unverified: number; refuted: number; endpoints: number; requests: number };
  findings: ReportFinding[];
  plausible: { title: string; endpoint: string; why: string; author: string | null }[];
  stories: { title: string; summary: string | null; author: string | null; verdict: ImpactStory['verdict']; steps: { n: number; title: string; endpoint: string; evidence: StepEvidence; note: string; findingNumber: number | null }[] }[];
  coverage: { percent: number; done: number; total: number; currentPhase: string; items: { phase: string; title: string; status: string; note: string | null }[] };
  leads: { total: number; open: number; done: number; dismissed: number };
  sources: string[];
  journal: { at: string; endpoint: string | null; text: string }[];
  focus: ProgramFocus;
  testing: { tested: number; testing: number; skipped: number; untested: number };
  testResults: { endpoint: string; method: string; host: string; path: string; result: TestResult; tester: string | null; defects: string[]; note: string | null }[];
  testRuns?: { name: string; at: string; counts: Record<TestResult, number>; caseCounts?: Record<TestResult, number>; gate?: 'go' | 'no-go' | null; decision?: 'go' | 'no-go' | null; signedBy?: string | null }[];
  testCases?: { ref: string; title: string; endpoint: string; tags: string[]; result: TestResult; actual: string | null; defect: string | null; tester: string | null }[];
  /** What changed since the report was last exported; since is null before the first export. */
  changes?: { since: string | null; confirmed: string[]; fixed: string[]; verified: string[]; reopened: string[]; runs: string[]; casesRun: number };
  markdown: string;
}

/* ---- Test runs: results saved per build or release, compared ---- */
export interface GateCheck { id: string; label: string; ok: boolean; detail: string }
export interface GateResult { verdict: 'go' | 'no-go'; checks: GateCheck[] }
export interface ReleaseGate { blockAtOrAbove: 'critical' | 'high' | 'medium' | 'low' | null; maxRegressions: number | null; maxBlocked: number | null; suites: { tag: string; minRunPct: number; minPassPct: number }[] }
export interface Signoff { decision: 'go' | 'no-go'; by: string | null; at: string | null; note: string | null }
export interface TestRun {
  id: string; name: string; note: string | null; author: string | null; environment?: string | null; assignee?: string | null; at: string; total: number; counts: Record<TestResult, number>;
  suite?: string | null; caseTotal?: number; caseCounts?: Record<TestResult, number>; gate?: GateResult | null; signoff?: Signoff | null;
}
export type RunChange = 'regression' | 'new-failure' | 'fixed' | 'still-failing' | 'not-retested' | 'newly-passed' | 'not-run-now' | 'unchanged';
export interface RunDiff {
  a: { id: string; name: string; environment?: string | null; at: string; counts: Record<TestResult, number> };
  b: { id: string; name: string; environment?: string | null; at: string; counts: Record<TestResult, number> };
  /** Endpoints clearly slower in b than in a: median time per run, in ms. */
  slower?: { key: string; endpointId: string | null; endpoint: string; host: string; before: number; after: number }[];
  counts: Record<RunChange, number>;
  rows: RunDiffRow[];
  /** Test cases compared, when either run has some; endpointId is the case id. */
  cases?: { counts: Record<RunChange, number>; rows: RunDiffRow[] } | null;
}
export interface RunDiffRow { key: string; endpointId: string | null; endpoint: string; host: string; before: TestResult | 'absent'; after: TestResult | 'absent'; change: RunChange; newDefects: string[]; goneDefects: string[] }
export const testRunsApi = {
  list: (p: string) => call<TestRun[]>(`/programs/${p}/test-runs`),
  create: (p: string, body: { name: string; note?: string; reset?: boolean; suite?: string; environment?: string; assignee?: string }) => call<TestRun & { reset: number }>(`/programs/${p}/test-runs`, json('POST', body)),
  signoff: (p: string, id: string, body: { decision: 'go' | 'no-go'; by?: string; note?: string }) => call<Signoff>(`/programs/${p}/test-runs/${id}/signoff`, json('POST', body)),
  gate: (p: string) => call<ReleaseGate>(`/programs/${p}/release-gate`),
  setGate: (p: string, g: ReleaseGate) => call<ReleaseGate>(`/programs/${p}/release-gate`, json('PUT', g)),
  readiness: (p: string, suite?: string) => call<{ gate: ReleaseGate; result: GateResult; regressions: number | null; cases: number }>(`/programs/${p}/release-gate/now${suite ? `?suite=${encodeURIComponent(suite)}` : ''}`),
  remove: (p: string, id: string) => call<{ ok: true }>(`/programs/${p}/test-runs/${id}`, { method: 'DELETE' }),
  compare: (p: string, a: string, b: string) => call<RunDiff>(`/programs/${p}/test-runs/compare?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`),
  junitUrl: (p: string, id: string) => `/api/programs/${p}/test-runs/${id}/junit.xml`,
};

/* ---- Identities, authorization matrix, graph insight, search ---- */

export interface Identity { id: string; label: string; color: string; fingerprints: string[]; createdAt: string }
export interface CredentialSeen { fingerprint: string; kind: string; requests: number; endpoints: number; firstSeenAt: string; lastSeenAt: string; identityId: string | null }
export interface MatrixCell { count: number; statuses: number[]; ok: number; denied: number; lastExchangeId: string; okSize: number | null }
export type MatrixFlag = 'same-object' | 'shared-object' | 'one-user-only' | 'anonymous-ok' | 'denied-for-some';
export interface AuthMatrix {
  identities: { id: string; label: string; color: string; fingerprints: number }[];
  columns: string[];
  rows: { endpoint: EndpointRef; cells: Record<string, MatrixCell>; flags: MatrixFlag[]; sameObject: { url: string; users: string[]; exchangeIds: string[] } | null }[];
}
export type ReviewStatus = 'untested' | 'testing' | 'tested' | 'skip';
export interface EndpointInsight {
  id: string;
  method: string;
  host: string;
  pathTemplate: string;
  hitCount: number;
  firstSeenAt: string;
  worstSeverity: string | null;
  confirmed: number;
  unverified: number;
  leads: number;
  review: ReviewStatus;
  reviewNote: string | null;
  /** Who is testing it (team name), when someone claimed it. */
  claimedBy?: string | null;
  /** Who set the test status (team name). */
  reviewedBy?: string | null;
  claimedAt?: string | null;
  roles: { id: string; count: number; ok: number; denied: number }[];
  flags: MatrixFlag[];
  links: { issues: number; shares: number; same: number };
  score: number;
  reasons: string[];
}
export interface LinkSide { endpoint: EndpointRef; exchanges: { id: string; method: string; path: string; status: number; startedAt: string; where: string[]; evidence: string }[] }
export interface LinkEvidence { source: LinkSide; target: LinkSide }
export interface SearchResults {
  endpoints: (EndpointRef & { hitCount: number })[];
  exchanges: { id: string; method: string; host: string; path: string; status: number; endpointId: string }[];
  findings: { id: string; title: string; status: HypothesisStatus; severity: string | null; endpointId: string }[];
  leads: { id: string; title: string; kind: string; severity: string; location: string; tool: string }[];
  declared: { id: string; method: string; host: string; pathTemplate: string; source: string }[];
}

export const insightApi = {
  identities: (p: string) => call<Identity[]>(`/programs/${p}/identities`),
  createIdentity: (p: string, body: { label: string; color?: string; fingerprints?: string[] }) => call<Identity>(`/programs/${p}/identities`, json('POST', body)),
  updateIdentity: (p: string, id: string, body: { label?: string; color?: string; fingerprints?: string[] }) => call<Identity>(`/programs/${p}/identities/${id}`, json('PATCH', body)),
  removeIdentity: (p: string, id: string) => call<{ ok: boolean }>(`/programs/${p}/identities/${id}`, { method: 'DELETE' }),
  credentials: (p: string) => call<CredentialSeen[]>(`/programs/${p}/credentials`),
  trail: (p: string, fp: string) => call<{ endpointId: string; first: string; last: string; requests: number; ok: number; denied: number; lastExchangeId: string }[]>(`/programs/${p}/credentials/${fp}/trail`),
  matrix: (p: string) => call<AuthMatrix>(`/programs/${p}/auth-matrix`),
  endpoints: (p: string) => call<EndpointInsight[]>(`/programs/${p}/insight/endpoints`),
  testNext: (p: string) => call<{ queue: EndpointInsight[]; done: EndpointInsight[]; progress: { tested: number; total: number } }>(`/programs/${p}/test-next`),
  review: (p: string, endpointId: string, body: { status: ReviewStatus; note?: string }) => call<unknown>(`/programs/${p}/endpoints/${endpointId}/review`, json('PUT', body)),
  reviewMany: (p: string, body: { endpointIds: string[]; status: ReviewStatus; onlyUntested?: boolean }) => call<{ changed: number; unchanged: number; notFound: number }>(`/programs/${p}/endpoints/review`, json('PUT', body)),
  link: (p: string, source: string, target: string, evidence: string[]) => call<LinkEvidence>(`/programs/${p}/graph/link${qs({ source, target, evidence: evidence.join(',') })}`),
  search: (p: string, q: string) => call<SearchResults>(`/programs/${p}/search${qs({ q })}`),
};

/* ---- Findings details, attachments ---- */

export interface Attachment { id: string; name: string; mime: string; bytes: number; sha256: string; createdAt: string }
export interface FindingVariant { endpoint: EndpointRef & { hitCount: number }; reasons: string[]; alreadyHasClass: boolean; review?: 'untested' | 'testing' | 'tested' | 'skip' }

export type EvidenceRole = 'baseline' | 'proof';
export interface Evidence { id: string; role: EvidenceRole; caption: string | null; createdAt: string; identity: string | null; exchange: { id: string; method: string; url: string; status: number; startedAt: string } }
export interface PocBlock { role: EvidenceRole; caption: string | null; identity: string | null; status: number; request: string; response: string; curl: string; /** The note written on this request in the proxy. */ note?: string }

export type PairKind = 'same-response' | 'both-allowed' | 'other-denied' | 'owner-denied';
export interface UserPair { target: string; kind: PairKind; text: string; baseline: { id: string; identity: string; status: number; size: number }; other: { id: string; identity: string; status: number; size: number } }

export interface ScopeDraft {
  model: string;
  name: string;
  include: { target: string; inText: boolean }[];
  exclude: { target: string; inText: boolean }[];
  requiredHeaders: { name: string; value: string }[];
  userAgent: string | null;
  maxRequestsPerSecond: number | null;
  notes: string;
  warnings: string[];
}
export interface PlatformScope { platform: string; name: string; url: string | null; include: string[]; exclude: string[]; skipped: { target: string; type: string; inScope: boolean }[]; notes: string[]; warnings: string[] }
export const scopeImportApi = { read: (text: string) => call<PlatformScope>('/scope-import', json('POST', { text })) };

export const scopeDraftApi = {
  draft: (policy: string) => call<ScopeDraft>('/ai/scope-draft', json('POST', { policy })),
};

export interface RepeatItem { id: string; at: string; status: number; size: number; identity: string | null; source: string }
export interface RequestChange { kind: 'method' | 'path' | 'query' | 'header' | 'auth' | 'body'; text: string }
export interface RepeatGroup { target: string; endpointId?: string; host?: string; interesting?: boolean; first: RepeatItem; repeats: (RepeatItem & { differs: string[]; target?: string; changes?: RequestChange[]; answerChanged?: boolean })[] }
export type Encoding = 'url' | 'base64' | 'base64url' | 'hex' | 'jwt' | 'html' | 'unicode';
export interface IdHint { kind: 'number' | 'prefixed-number' | 'uuid' | 'json-id' | 'email'; value: string; neighbours: string[] }
export interface DecodeResult { input: string; steps: { encoding: Encoding; output: string }[]; plain: string; hint: IdHint | null; reencoded: { plain: string; encoded: string }[] }
export interface EncodedIdRow { where: string; raw: string; decoded: string; chain: Encoding[]; hint: IdHint; exchangeId: string; endpointId: string; method: string; endpoint: string; side: 'request' | 'response'; count: number }

export const decodeApi = {
  decode: (text: string) => call<DecodeResult>('/decode', { method: 'POST', body: JSON.stringify({ text }), headers: { 'Content-Type': 'application/json' } }),
  encodedIds: (p: string) => call<EncodedIdRow[]>(`/programs/${p}/encoded-ids`),
  allRepeats: (p: string, source?: string) => call<RepeatGroup[]>(`/programs/${p}/repeats${source ? `?source=${encodeURIComponent(source)}` : ''}`),
};

export type FindingStage = 'idea' | 'checking' | 'confirmed' | 'reported';

export interface TimelineRow { session: number; id: string; endpointId: string; at: string; method: string; path: string; status: number; issued: string[] }

export interface RequestAdvice {
  model: string;
  /** Set when a cloud model answered: where the masked prompt went. */
  sentTo?: string;
  user: string | null;
  otherUsers: string[];
  /** The short facts about this endpoint the model was given. */
  evidence: string[];
  summary: string;
  answer: string;
  risk: { level: 'none' | 'low' | 'medium' | 'high' | 'critical'; why: string } | null;
  sensitive: { part: string; why: string }[];
  checks: { check: string; why: string; expect: string }[];
}
export interface FindingReview {
  model: string;
  sentTo?: string;
  /** How many captured requests are linked to the finding. */
  evidence: number;
  /** The short facts about the endpoint the model was given. */
  facts: string[];
  verdict: 'supported' | 'weak' | 'contradicted' | 'unclear';
  why: string;
  answer: string;
  missing: string[];
  confirm: { check: string; expect: string }[];
  suggested: { expected: string; actual: string; steps: string[] };
}
export const adviceApi = {
  ask: (p: string, exchangeId: string, body: { question: string; history: { question: string; answer: string }[] }) => call<RequestAdvice>(`/programs/${p}/exchanges/${exchangeId}/ask`, json('POST', body)),
  reviewFinding: (p: string, id: string, body: { question: string; history: { question: string; answer: string }[] }) => call<FindingReview>(`/programs/${p}/hypotheses/${id}/review`, json('POST', body)),
};

/* ---- Cloud models (opt-in) ---- */

export type CloudPresetId = 'openai' | 'openrouter' | 'deepseek' | 'mistral' | 'groq' | 'azure-openai' | 'anthropic' | 'bedrock' | 'vertex' | 'foundry';
export type CloudJob = 'review' | 'ask' | 'triage' | 'rules';
export interface CloudPreset { id: CloudPresetId; label: string; connector: 'openai-style' | 'anthropic'; needs: 'key' | 'key+resource' | 'aws' | 'gcp'; where: string; defaultModel: string | null; modelHint: string }
export interface CloudProviderView { id: string; preset: CloudPresetId; label: string; model: string; where: string; region?: string; resource?: string; project?: string; hasKey: boolean; price: { in: number; out: number } | null; blocked: string | null }
export interface CloudOverview {
  providers: CloudProviderView[];
  monthlyLimitUsd: number | null;
  effectiveLimitUsd: number | null;
  spend: { month: string; usd: number; calls: number; inTokens: number; outTokens: number; unpriced: number };
  policy: { cloudModels: 'allowed' | 'off'; allowedProviders: CloudPresetId[] | null; maxMonthlyUsd: number | null; source: string | null };
  presets: CloudPreset[];
  jobs: CloudJob[];
}
export interface ProgramCloud { providerId: string; provider: string; model: string; where: string; jobs: CloudJob[]; enabledAt: string; blocked: string | null }
export const cloudApi = {
  overview: () => call<CloudOverview>('/ai/cloud'),
  save: (body: Record<string, unknown>) => call<CloudProviderView>('/ai/cloud/providers', json('POST', body)),
  remove: (id: string) => call<{ ok: true }>(`/ai/cloud/providers/${id}`, { method: 'DELETE' }),
  test: (id: string) => call<{ ok: true; latencyMs: number } | { ok: false; error: string }>(`/ai/cloud/providers/${id}/test`, { method: 'POST' }),
  limit: (monthlyLimitUsd: number | null) => call<CloudOverview>('/ai/cloud/limit', json('PUT', { monthlyLimitUsd })),
  program: (p: string, preview = false) => call<{ current: ProgramCloud | null; preview?: { endpoint: string; system: string; user: string } | null }>(`/programs/${p}/cloud${preview ? '?preview=1' : ''}`),
  setProgram: (p: string, body: { enabled: false } | { providerId: string; jobs: CloudJob[]; previewSeen: true }) => call<{ current: ProgramCloud | null }>(`/programs/${p}/cloud`, json('PUT', body)),
};
export const CLOUD_JOB_LABEL: Record<CloudJob, string> = {
  review: 'Review a finding',
  ask: 'Ask about a request',
  triage: 'Look at endpoints for ideas (many calls)',
  rules: 'Draft watch rules',
};

export interface JournalEntry { id: string; endpointId: string | null; text: string; createdAt: string; author?: string | null }

/** Baseline and proof side by side (core: proofComparison). */
export type DiffKind = 'same' | 'changed' | 'removed' | 'added' | 'skipped';
export interface DiffRow { kind: DiffKind; left: string | null; right: string | null; count?: number }
export interface ProofSide { identity: string | null; status: number; method: string; url: string; caption: string | null }
export interface ProofComparison {
  baseline: ProofSide;
  proof: ProofSide;
  request: DiffRow[];
  response: DiffRow[];
  changes: { kind: string; text: string }[];
  facts: string[];
  summary: string;
  /** Steps to reproduce written from the captures; the report uses them. */
  steps: string[];
}

export type StepEvidence = 'demonstrated' | 'confirmed' | 'plausible';
export interface StoryStep { n: number; hypothesisId: string; title: string; endpoint: string; evidence: StepEvidence; note: string }
export interface ImpactStory {
  id: string;
  title: string;
  summary: string | null;
  author: string | null;
  steps: StoryStep[];
  verdict: { level: 'demonstrated' | 'confirmed' | 'partly' | 'plausible'; text: string };
}
export interface StoryInput { title: string; summary?: string; steps: { hypothesisId: string; note?: string }[] }

export type RetestVerdict = 'fixed' | 'open' | 'changed' | 'not-retested' | 'no-proof';
export interface RetestRow { findingId: string; title: string; severity: string | null; endpoint: string; verdict: RetestVerdict; reason: string; retestedAt: string | null; exchangeId: string | null }

export interface FindingComment { id: string; hypothesisId: string; author: string | null; text: string; createdAt: string }

export type Attention = 'high' | 'medium' | 'low';
export interface ChangeRow {
  endpoint: { id: string; method: string; host: string; pathTemplate: string };
  user: string;
  before: { exchangeId: string; at: string };
  after: { exchangeId: string; at: string };
  attention: Attention;
  changes: { kind: string; attention: Attention; text: string }[];
}
export interface ChangeWatch {
  since: string | null;
  imports: { id: string; fileName: string; adapter: string; importedAt: string; firstCapture: string | null }[];
  changes: ChangeRow[];
  newEndpoints: { id: string; method: string; host: string; pathTemplate: string }[];
  notSeen: { id: string; method: string; host: string; pathTemplate: string; lastSeenAt: string }[];
}
export const changesApi = {
  get: (p: string, since?: string) => call<ChangeWatch>(`/programs/${p}/changes${since ? `?since=${encodeURIComponent(since)}` : ''}`),
};

export const findingsApi = {
  allComments: (p: string) => call<{ id: string; author: string | null; text: string; createdAt: string; finding: { id: string; title: string; status: string } }[]>(`/programs/${p}/comments`),
  comments: (p: string, id: string) => call<FindingComment[]>(`/programs/${p}/hypotheses/${id}/comments`),
  addComment: (p: string, id: string, text: string) => call<FindingComment>(`/programs/${p}/hypotheses/${id}/comments`, json('POST', { text })),
  removeComment: (p: string, commentId: string) => call<{ ok: boolean }>(`/programs/${p}/comments/${commentId}`, { method: 'DELETE' }),
  claim: (p: string, endpointId: string, on: boolean) => call<{ status: string; claimedBy: string | null }>(`/programs/${p}/endpoints/${endpointId}/claim`, json('POST', { on })),
  retest: (p: string) => call<{ findings: RetestRow[]; counts: Record<RetestVerdict, number> }>(`/programs/${p}/retest`),
  stories: (p: string) => call<ImpactStory[]>(`/programs/${p}/stories`),
  saveStory: (p: string, id: string | null, body: StoryInput) => call<ImpactStory>(id ? `/programs/${p}/stories/${id}` : `/programs/${p}/stories`, json(id ? 'PUT' : 'POST', body)),
  removeStory: (p: string, id: string) => call<{ ok: boolean }>(`/programs/${p}/stories/${id}`, { method: 'DELETE' }),
  proof: (p: string, id: string) => call<{ proof: { title: string; comparison: ProofComparison } | null }>(`/programs/${p}/hypotheses/${id}/proof`),
  proofImageUrl: (p: string, id: string) => `/api/programs/${p}/hypotheses/${id}/proof.svg`,
  journal: (p: string, endpointId?: string) => call<JournalEntry[]>(`/programs/${p}/journal${endpointId ? `?endpointId=${endpointId}` : ''}`),
  addNote: (p: string, body: { text: string; endpointId?: string }) => call<JournalEntry>(`/programs/${p}/journal`, json('POST', body)),
  removeNote: (p: string, id: string) => call<{ ok: boolean }>(`/programs/${p}/journal/${id}`, { method: 'DELETE' }),
  timeline: (p: string, identity: string) => call<TimelineRow[]>(`/programs/${p}/timeline?identity=${encodeURIComponent(identity)}`),
  stage: (p: string, id: string, stage: FindingStage) => call<Hypothesis>(`/programs/${p}/hypotheses/${id}/stage`, json('PATCH', { stage })),
  repeats: (p: string, endpointId: string) => call<RepeatGroup[]>(`/programs/${p}/endpoints/${endpointId}/repeats`),
  userPairs: (p: string, endpointId: string) => call<UserPair[]>(`/programs/${p}/endpoints/${endpointId}/user-pairs`),
  findingFromPair: (p: string, endpointId: string, body: { baselineId: string; proofId: string }) => call<Hypothesis>(`/programs/${p}/endpoints/${endpointId}/user-pairs/finding`, json('POST', body)),
  evidence: (p: string, id: string) => call<Evidence[]>(`/programs/${p}/hypotheses/${id}/evidence`),
  addEvidence: (p: string, id: string, body: { exchangeId: string; role: EvidenceRole; caption?: string }) => call<unknown>(`/programs/${p}/hypotheses/${id}/evidence`, json('POST', body)),
  removeEvidence: (p: string, evidenceId: string) => call<{ ok: boolean }>(`/programs/${p}/evidence/${evidenceId}`, { method: 'DELETE' }),
  details: (p: string, id: string, body: { cvss?: string | null; cwe?: string | null; plausible?: boolean; expected?: string | null; actual?: string | null; assignee?: string | null }) => call<Hypothesis>(`/programs/${p}/hypotheses/${id}/details`, json('PATCH', body)),
  assign: (p: string, ids: string[], assignee: string | null) => call<{ updated: number; assignee: string | null }>(`/programs/${p}/hypotheses/assign`, json('PUT', { ids, assignee })),
  classes: (p: string) => call<{ classes: Record<string, { label: string; ids: string[]; unverified: number; confirmed: number; refuted: number }>; byId: Record<string, string>; cwe: Record<string, string[]> }>(`/programs/${p}/finding-classes`),
  variants: (p: string, id: string) => call<{ class: string; variants: FindingVariant[] }>(`/programs/${p}/hypotheses/${id}/variants`),
  attachments: (p: string, id: string) => call<Attachment[]>(`/programs/${p}/hypotheses/${id}/attachments`),
  attach: (p: string, id: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return call<Attachment>(`/programs/${p}/hypotheses/${id}/attachments`, { method: 'POST', body: form });
  },
  detach: (p: string, attachmentId: string) => call<{ ok: boolean }>(`/programs/${p}/attachments/${attachmentId}`, { method: 'DELETE' }),
  url: (p: string, attachmentId: string) => `/api/programs/${p}/attachments/${attachmentId}`,
};

/* ---- Backup, restore, delete ---- */

async function download(path: string, body: unknown, retried = false): Promise<{ blob: Blob; name: string }> {
  const res = await fetch(`/api${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', 'X-ScopeLace-Client': '1' } });
  if (!res.ok) {
    const b = (await res.json().catch(() => ({}))) as { message?: string; code?: string; action?: string };
    if (res.status === 403 && b.code === 'STEP_UP_REQUIRED' && !retried && stepUpHandler) {
      if (await stepUpHandler(b.action ?? 'continue')) return download(path, body, true);
      throw new CancelledError();
    }
    throw new ApiError(res.status, b.message ?? res.statusText);
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? 'backup.slbackup';
  return { blob: await res.blob(), name };
}

export type TeamFolderState =
  | { configured: false }
  | { configured: true; folder: string; handle: string; file: string; lastExportAt: string | null; lastError: string | null; teammates: { name: string; at: string; added: number; error: string | null }[] };

export const teamApi = {
  state: (p: string) => call<TeamFolderState>(`/programs/${p}/team-folder`),
  configure: (p: string, body: { folder: string; handle: string; passphrase: string }) => call<TeamFolderState>(`/programs/${p}/team-folder`, json('PUT', body)),
  sync: (p: string) => call<TeamFolderState>(`/programs/${p}/team-folder/sync`, json('POST', {})),
  stop: (p: string) => call<TeamFolderState>(`/programs/${p}/team-folder`, { method: 'DELETE' }),
};

export interface LeavesPreview { counts: Record<string, number>; attachments: { name: string; mime: string; bytes: number }[]; residual: { table: string; field: string; kinds: string[] }[]; complete: boolean }

export const backupApi = {
  preview: (p: string) => call<LeavesPreview>(`/programs/${p}/backup/preview`),
  backup: (p: string, passphrase: string, author?: string) => download(`/programs/${p}/backup`, { passphrase, ...(author && { author }) }),
  merge: (p: string, file: File, passphrase: string, anyProgram: boolean) => {
    const form = new FormData();
    form.append('file', file);
    form.append('passphrase', passphrase);
    if (anyProgram) form.append('anyProgram', 'true');
    return call<{ author: string; from: string; counts: Record<string, { added: number; kept: number; updated?: number }> }>(`/programs/${p}/merge`, { method: 'POST', body: form });
  },
  contributors: (p: string) => call<{ people: { handle: string | null; findings: number; notes: number }[]; merges: { at: string; detail: { author?: string; counts?: Record<string, { added: number }> } }[] }>(`/programs/${p}/contributors`),
  restore: (file: File, passphrase: string, newId?: string) => {
    const form = new FormData();
    form.append('file', file);
    form.append('passphrase', passphrase);
    if (newId) form.append('newId', newId);
    return call<{ id: string; rows: Record<string, number> }>('/programs/restore', { method: 'POST', body: form });
  },
  remove: (p: string, confirm: string) => call<{ ok: boolean }>(`/programs/${p}`, json('DELETE', { confirm })),
};

/* ---- Pre-recorded labs ---- */

export interface LabInfo { id: string; title: string; theme: string; port: number; users: { label: string; role: string }[]; programId: string; loaded: boolean }
export const labsApi = {
  list: () => call<LabInfo[]>('/labs'),
  load: (id: string) => call<{ programId: string; users: { label: string; requests: number; fingerprints: number }[] }>(`/labs/${id}/load`, { method: 'POST' }),
};

/* ---- Watch rules ---- */

export type RuleTarget = 'request.url' | 'request.path' | 'request.method' | 'request.headers' | 'request.body' | 'response.status' | 'response.headers' | 'response.body' | 'response.time' | 'response.size';
export type RuleOp = 'contains' | 'not-contains' | 'equals' | 'not-equals' | 'regex' | 'exists' | 'missing' | 'gt' | 'lt' | 'in';
export interface RuleCondition { target: RuleTarget; header?: string | undefined; op: RuleOp; value?: string | number | (string | number)[]; caseSensitive?: boolean }
export interface RuleDefinition { on: 'exchange' | 'new-endpoint'; scope: { methods?: string[] | undefined; path?: string | undefined; hosts?: string[] | undefined }; all: RuleCondition[]; any: RuleCondition[] }
export interface RuleDraft { name: string; description?: string; severity: 'info' | 'low' | 'medium' | 'high' | 'critical'; definition: RuleDefinition }
export interface WatchRule extends RuleDraft { id: string; programId: string | null; enabled: boolean; source: string; prompt: string | null; author?: string | null; createdAt: string; matches: { total: number; new: number } }
export interface RuleHit { exchangeId: string | null; endpointId: string; method: string; path: string; status: number | null; reasons: string[] }
export interface RuleTest { scanned: number; matched: number; sample: RuleHit[] }
export interface RuleMatchRow { id: string; ruleId: string; exchangeId: string | null; endpointId: string | null; reasons: string[]; status: 'new' | 'reviewed' | 'dismissed'; createdAt: string; rule: { name: string; severity: string }; endpoint: EndpointRef | null }

export const rulesApi = {
  list: (p: string) => call<WatchRule[]>(`/programs/${p}/rules`),
  starters: (p: string) => call<RuleDraft[]>(`/programs/${p}/rules/starters`),
  packs: (p: string) => call<RulePackRow[]>(`/programs/${p}/rules/packs`),
  exportPack: (p: string) => call<{ format: string; rules: unknown[] }>(`/programs/${p}/rules/export`),
  importPack: (p: string, pack: unknown) => call<{ added: string[]; skipped: string[]; invalid: { name: string; why: string }[] }>(`/programs/${p}/rules/import`, json('POST', pack)),
  setPack: (p: string, id: string, enabled: boolean) => call<{ changed: number }>(`/programs/${p}/rules/packs/${id}`, json('PATCH', { enabled })),
  removePack: (p: string, id: string) => call<{ removed: number }>(`/programs/${p}/rules/packs/${id}`, { method: 'DELETE' }),
  installPack: (p: string, id: string) => call<{ pack: string; added: number }>(`/programs/${p}/rules/packs/${id}`, json('POST', {})),
  create: (p: string, rule: RuleDraft & { source?: string; prompt?: string; allPrograms?: boolean }) => call<WatchRule>(`/programs/${p}/rules`, json('POST', rule)),
  update: (p: string, id: string, body: Partial<RuleDraft> & { enabled?: boolean }) => call<WatchRule>(`/programs/${p}/rules/${id}`, json('PATCH', body)),
  remove: (p: string, id: string) => call<{ ok: boolean }>(`/programs/${p}/rules/${id}`, { method: 'DELETE' }),
  test: (p: string, definition: RuleDefinition) => call<RuleTest>(`/programs/${p}/rules/test`, json('POST', { definition })),
  draft: (p: string, body: { prompt?: string; hypothesisId?: string }) => call<{ model: string; attempts: number; rule: RuleDraft; prompt: string; test: RuleTest }>(`/programs/${p}/rules/draft`, json('POST', body)),
  /** Rules the local model proposes for this app from its traffic; nothing saved. */
  suggest: (p: string) => call<{ model: string; rules: { rule: RuleDraft; test: { scanned: number; matched: number } }[]; dropped: string[] }>(`/programs/${p}/rules/suggest`, json('POST', {})),
  run: (p: string, id?: string) => call<{ rules: number; added: number }>(id ? `/programs/${p}/rules/${id}/run` : `/programs/${p}/rules/run`, { method: 'POST' }),
  matches: (p: string, q: { ruleId?: string; status?: string } = {}) => call<RuleMatchRow[]>(`/programs/${p}/rule-matches${qs(q)}`),
  setMatch: (p: string, id: string, status: RuleMatchRow['status']) => call<unknown>(`/programs/${p}/rule-matches/${id}`, json('PATCH', { status })),
};

/* ---- Browser extension keys ---- */

export interface IngestKey { id: string; label: string; prefix: string; kind?: 'ingest' | 'automation'; uses: number; lastUsedAt: string | null; createdAt: string }
export const ingestApi = {
  list: (p: string) => call<IngestKey[]>(`/programs/${p}/ingest-keys`),
  create: (p: string, label: string, kind: 'ingest' | 'automation' = 'ingest') => call<{ id: string; label: string; prefix: string; token: string }>(`/programs/${p}/ingest-keys`, json('POST', { label, kind })),
  revoke: (p: string, id: string) => call<{ ok: boolean }>(`/programs/${p}/ingest-keys/${id}`, { method: 'DELETE' }),
};

export type SubmissionState = 'submitted' | 'needs-info' | 'triaged' | 'resolved' | 'paid' | 'duplicate' | 'informative' | 'not-applicable';
export const SUBMISSION_STATE_LABEL: Record<SubmissionState, string> = {
  submitted: 'Reported', 'needs-info': 'Needs more info', triaged: 'Accepted', resolved: 'Fixed', paid: 'Paid', duplicate: 'Duplicate', informative: "Won't fix", 'not-applicable': 'Not applicable',
};
export const SUBMISSION_PLATFORM_LABEL: Record<string, string> = { hackerone: 'HackerOne', bugcrowd: 'Bugcrowd', intigriti: 'Intigriti', yeswehack: 'YesWeHack', jira: 'Jira', github: 'GitHub Issues', gitlab: 'GitLab Issues', linear: 'Linear', email: 'Email / client', other: 'Other' };
export interface Submission { id: string; platform: string; reference: string | null; state: SubmissionState; payout: number | null; currency: string; submittedAt: string; paidAt: string | null; note: string | null; history: { state: string; at: string }[] }
export interface BountyRow extends Submission { programId: string; programName: string; hypothesisId: string; title: string; severity: string | null; endpoint: string; updatedAt: string }
export interface BountySummary { count: number; byState: Record<string, number>; paid: Record<string, number>; pending: Record<string, number>; byMonth: { month: string; currency: string; amount: number }[]; byProgram: { programId: string; submitted: number; accepted: number; paid: Record<string, number> }[]; acceptance: number | null; daysToTriage: number | null; daysToPay: number | null }
export interface SimilarFinding { id: string; programId: string; programName: string; title: string; why: string; score: number; submission: { platform: string; state: string; reference: string | null; submittedAt: string } | null }
export interface ProgramCard { id: string; name: string; updatedAt: string; killSwitch: boolean; discovery: boolean; inScopeRules: number; expiresAt: string | null; daysLeft: number | null; endpoints: number; tested: number; untested: number; unverified: number; confirmed: number; submissions: number; waiting: number; paid: Record<string, number>; lastTraffic: string | null }
export const bountyApi = {
  list: (programId?: string) => call<{ summary: BountySummary; rows: BountyRow[] }>(`/bounties${programId ? `?programId=${encodeURIComponent(programId)}` : ''}`),
  save: (p: string, hypothesisId: string, body: Partial<{ platform: string; reference: string; state: SubmissionState; payout: number | null; currency: string; submittedAt: string; paidAt: string; note: string }>) => call<Submission>(`/programs/${p}/hypotheses/${hypothesisId}/submission`, json('PUT', body)),
  remove: (p: string, hypothesisId: string) => call<unknown>(`/programs/${p}/hypotheses/${hypothesisId}/submission`, { method: 'DELETE' }),
  similar: (p: string, hypothesisId: string) => call<SimilarFinding[]>(`/programs/${p}/hypotheses/${hypothesisId}/similar`),
  dashboard: () => call<{ programs: ProgramCard[]; bounties: { paid: Record<string, number>; pending: Record<string, number>; count: number; acceptance: number | null; byMonth: { month: string; currency: string; amount: number }[] } }>('/dashboard'),
};

/** 1234.5 USD → "$1,234.50"; other currencies by their code. */
export const money = (amount: number, currency: string) => {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: amount % 1 ? 2 : 0 }).format(amount);
  } catch {
    return `${amount} ${currency}`;
  }
};
export const moneyList = (m: Record<string, number>) => Object.entries(m).map(([c, a]) => money(a, c)).join(' + ') || '—';

/* ---------- Goal map ---------- */

export type GoalStatus = 'open' | 'met' | 'dropped';
export interface Goal {
  id: string;
  title: string;
  why: string | null;
  status: GoalStatus;
  author: string | null;
  createdAt: string;
  endpoints: { linkId: string; id: string; method: string; host: string; pathTemplate: string; review: string }[];
  findings: { linkId: string; id: string; title: string; status: HypothesisStatus; severity: string | null; endpointId: string; reported: boolean }[];
  progress: { endpoints: number; tested: number; findings: number; confirmed: number; ruledOut: number };
}
export const goalsApi = {
  list: (programId: string) => call<Goal[]>(`/programs/${programId}/goals`),
  create: (programId: string, title: string, why: string) => call<{ id: string }>(`/programs/${programId}/goals`, json('POST', { title, why })),
  update: (programId: string, goalId: string, body: Partial<{ title: string; why: string | null; status: GoalStatus }>) => call<unknown>(`/programs/${programId}/goals/${goalId}`, json('PATCH', body)),
  remove: (programId: string, goalId: string) => call<unknown>(`/programs/${programId}/goals/${goalId}`, { method: 'DELETE' }),
  link: (programId: string, goalId: string, body: { endpointId: string } | { hypothesisId: string }) => call<unknown>(`/programs/${programId}/goals/${goalId}/links`, json('POST', body)),
  unlink: (programId: string, goalId: string, linkId: string) => call<unknown>(`/programs/${programId}/goals/${goalId}/links/${linkId}`, { method: 'DELETE' }),
};

export type ContractDecision = 'bug' | 'expected' | 'doc';
export type DifferenceKind = 'missing' | 'wrong-type' | 'not-documented' | 'unexpected-value' | 'shape' | 'null';
export interface ContractProblem { at: string; problem: string; count: number; exampleId: string; exampleStatus: number; kind: DifferenceKind; expected: string; observed: string; review: ContractDecision | null }
export interface ContractOperation { id: string; opKey: string; method: string; host: string; pathTemplate: string; summary: string | null; documentedStatuses: string[]; endpointIds: string[]; checked: number; passed: number; skipped: number; statuses: { status: number; count: number; exampleId: string; review: ContractDecision | null }[]; problems: ContractProblem[] }
export interface ContractReport {
  documented: number;
  withSchema: number;
  called: number;
  failing: number;
  operations: ContractOperation[];
}

/* ---- Test cases and the defect lifecycle ---- */
export type DefectState = 'open' | 'fixed' | 'verified' | 'reopened';
export type CaseResult = 'passed' | 'failed' | 'blocked' | 'skipped' | 'not-run';
export interface TestCase {
  id: string; number: number; ref: string; title: string; preconditions: string | null; steps: string[]; expected: string | null; tags: string[];
  endpoint: { id: string; method: string; host: string; pathTemplate: string } | null; externalId: string | null;
  result: CaseResult; actual: string | null; resultNote: string | null; testedBy: string | null; testedAt: string | null;
  defect: { id: string; title: string; severity: string | null; status: string; state: DefectState } | null;
  /** In the list: new answers on its operation since the verdict, or null. */
  changed?: { requests: number; newStatuses: number[] } | null;
  /** Who should run it; null = anyone. */
  assignee: string | null; assignedAt: string | null; author: string | null; updatedAt: string;
}
export interface TestCaseInput { title?: string; preconditions?: string | null; steps?: string[]; expected?: string | null; tags?: string[]; endpointId?: string | null; assignee?: string | null }
export type SuggestionKind = 'works' | 'other-user' | 'signed-out' | 'bad-input' | 'unknown-id';
export interface CaseSuggestion { key: string; kind: SuggestionKind; endpointId: string | null; endpoint: string; title: string; preconditions: string; steps: string[]; expected: string; tags: string; basis: 'traffic' | 'documentation' | 'both'; exists: boolean }
export type CardRequest = ExchangeRow & { identity: string | null; meets: boolean | null };
export interface TestCardData { case: TestCase; expectedStatuses: string[]; createdAt: string; before: CardRequest[]; returned: CardRequest[] }
export const testCasesApi = {
  card: (p: string, id: string) => call<TestCardData>(`/programs/${p}/test-cases/${id}/card`),
  list: (p: string) => call<TestCase[]>(`/programs/${p}/test-cases`),
  me: (p: string) => call<{ name: string | null }>(`/programs/${p}/test-cases/me`),
  assign: (p: string, ids: string[], assignee: string | null) => call<{ updated: number; assignee: string | null }>(`/programs/${p}/test-cases/assign`, json('PUT', { ids, assignee })),
  suggestions: (p: string) => call<{ endpoints: number; suggestions: CaseSuggestion[] }>(`/programs/${p}/test-cases/suggestions`),
  addSuggestions: (p: string, keys: string[]) => call<{ added: number; skipped: number }>(`/programs/${p}/test-cases/suggestions`, json('POST', { keys })),
  create: (p: string, body: TestCaseInput) => call<TestCase>(`/programs/${p}/test-cases`, json('POST', body)),
  update: (p: string, id: string, body: TestCaseInput) => call<TestCase>(`/programs/${p}/test-cases/${id}`, json('PATCH', body)),
  remove: (p: string, id: string) => call<{ ok: true }>(`/programs/${p}/test-cases/${id}`, { method: 'DELETE' }),
  result: (p: string, id: string, body: { result: CaseResult; actual?: string; note?: string }) => call<TestCase>(`/programs/${p}/test-cases/${id}/result`, json('PUT', body)),
  defect: (p: string, id: string, severity: string) => call<TestCase>(`/programs/${p}/test-cases/${id}/defect`, json('POST', { severity })),
  importCsv: (p: string, csv: string) => call<{ added: number; kept: number; unmatched: number; skipped: number; columns: Record<string, string> }>(`/programs/${p}/test-cases/import`, json('POST', { csv })),
  exportUrl: (p: string) => `/api/programs/${p}/test-cases/export.csv`,
  results: (p: string, text: string) => call<{ format: 'junit' | 'newman'; total: number; updated: number; created: number; passed: number; failed: number; skipped: number; linked: number }>(`/programs/${p}/test-cases/results`, json('POST', { text })),
};
export interface QueueRow {
  id: string; title: string; severity: string | null; state: DefectState; endpoint: { id: string; label: string }; steps: string[]; expected: string | null; actual: string | null;
  fixedIn: string | null; fixedAt: string | null; verifiedIn: string | null; verifiedAt: string | null; reopenCount: number; proofExchangeId: string | null;
  retest: { verdict: RetestVerdict; reason: string; at: string | null; exchangeId: string | null } | null; cases: { id: string; number: number; title: string }[];
}
export const defectsApi = {
  queue: (p: string) => call<{ rows: QueueRow[]; counts: Record<DefectState, number> }>(`/programs/${p}/retest-queue`),
  act: (p: string, id: string, body: { action: 'fixed' | 'verify' | 'reopen'; build?: string; actual?: string; note?: string }) => call<Hypothesis>(`/programs/${p}/hypotheses/${id}/defect`, json('PATCH', body)),
};

/** Coverage by role: what a tester recorded per endpoint, test user and environment, beside what the traffic showed. */
export type RoleStatus = 'verified' | 'pending' | 'failed' | 'na';
export interface RoleCoverage {
  environment: string;
  environments: string[];
  roles: { key: string; label: string; color: string; identityId: string | null }[];
  rows: {
    endpoint: EndpointRef;
    cells: Record<string, { status: RoleStatus; note: string | null; recordedBy: string | null; updatedAt: string }>;
    observed: Record<string, { count: number; ok: number; denied: number }>;
  }[];
  counts: Record<RoleStatus | 'recorded', number>;
  cellsTotal: number;
}
export const roleCoverageApi = {
  get: (p: string, environment?: string) => call<RoleCoverage>(`/programs/${p}/role-coverage${environment !== undefined ? `?environment=${encodeURIComponent(environment)}` : ''}`),
  set: (p: string, body: { endpointId: string; role: string; environment: string; status: RoleStatus | null; note?: string }) => call<unknown>(`/programs/${p}/role-coverage`, json('PUT', body)),
  setMany: (p: string, body: { environment: string; cells: RoleCell[] }) => call<{ recorded: number; cleared: number }>(`/programs/${p}/role-coverage/many`, json('PUT', body)),
};
export interface InvEp { id: string; method: string; host: string; pathTemplate: string }
interface InvUser { id: string; label: string; color: string }
interface InvCount { endpoint: InvEp; requests: number; ok: number; denied: number }
export interface UserInvestigation {
  mode: 'user';
  center: InvUser;
  tokens: { fingerprint: string; kind: string; requests: number; issuer: InvEp | null; endpoints: InvCount[]; moreEndpoints: number }[];
  objects: { value: string; endpoints: string[]; others: InvUser[] }[];
  more: { tokens: number; objects: number };
}
export interface IdInvestigation { mode: 'id'; center: { value: string }; users: { user: InvUser; endpoints: InvCount[] }[]; more: { endpoints: number } }
export const investigateApi = {
  user: (p: string, id: string) => call<UserInvestigation | IdInvestigation>(`/programs/${p}/investigate?user=${encodeURIComponent(id)}`),
  id: (p: string, value: string) => call<UserInvestigation | IdInvestigation>(`/programs/${p}/investigate?id=${encodeURIComponent(value)}`),
};
export interface RoleCell { endpointId: string; role: string; status: RoleStatus | null; note?: string | null }
