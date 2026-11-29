/*
 * Local models worth trying, by job and by the memory they need. These are
 * starting candidates to evaluate on your own traffic, not a ranking: general
 * benchmarks do not prove precision on security review. Each entry names its
 * licence and official source; uncensored or "abliterated" re-uploads and
 * attack-focused models are deliberately not listed. Checked 24 Nov 2026.
 */

export type CatalogJob = 'triage' | 'deep' | 'secondOpinion';
export type Tier = 'limited' | 'laptop' | 'workstation';

export interface CatalogModel {
  id: string;
  name: string;
  /** What to type for Ollama (`ollama pull <tag>`); other servers search by name. */
  tag: string;
  maker: string;
  params: string;
  /** Approximate download, GB, at the quantization the tag pulls. */
  downloadGb: number;
  /** Rough memory to run it with a working context: weights plus headroom. */
  needGb: number;
  tier: Tier;
  jobs: CatalogJob[];
  kind: 'general' | 'code' | 'security';
  good: string;
  licence: string;
  /** True when the licence is clear and permissive; false = read it before use. */
  licenceClear: boolean;
  source: string;
}

export const TIERS: Record<Tier, { label: string; memory: string; advice: string }> = {
  limited: { label: 'Limited memory', memory: '8–16 GB', advice: 'Watch rules plus one small model, short context, analysis on request.' },
  laptop: { label: 'Laptop', memory: '16–32 GB', advice: 'A small model for every endpoint, a mid-size one for the careful look.' },
  workstation: { label: 'Workstation', memory: '64 GB +', advice: 'A larger model for deep comparisons, plus an optional second opinion.' },
};

export const CATALOG: CatalogModel[] = [
  {
    id: 'qwen3-4b', name: 'Qwen3 4B', tag: 'qwen3:4b', maker: 'Alibaba Qwen', params: '4B', downloadGb: 2.5, needGb: 6, tier: 'limited',
    jobs: ['triage'], kind: 'general', good: 'Endpoint labels, short request summaries, routing. Fast on any recent laptop.',
    licence: 'Apache 2.0', licenceClear: true, source: 'https://huggingface.co/Qwen/Qwen3-4B',
  },
  {
    id: 'qwen3-8b', name: 'Qwen3 8B', tag: 'qwen3:8b', maker: 'Alibaba Qwen', params: '8B', downloadGb: 5.2, needGb: 8, tier: 'limited',
    jobs: ['triage'], kind: 'general', good: 'The default quick look: triage of every new endpoint and questions about one request.',
    licence: 'Apache 2.0', licenceClear: true, source: 'https://huggingface.co/Qwen/Qwen3-8B',
  },
  {
    id: 'foundation-sec-reasoning', name: 'Foundation-Sec 8B Reasoning', tag: 'hf.co/fdtn-ai/Foundation-Sec-8B-Reasoning-Q8_0-GGUF', maker: 'Cisco Foundation AI', params: '8B', downloadGb: 8.5, needGb: 12, tier: 'laptop',
    jobs: ['triage', 'secondOpinion'], kind: 'security', good: 'Trained further on security text: vulnerability classes, explaining what a finding means, a security-minded second opinion. May not know issues newer than its training.',
    licence: 'Custom: see NOTICE.md on the model page', licenceClear: false, source: 'https://huggingface.co/fdtn-ai/Foundation-Sec-8B-Reasoning',
  },
  {
    id: 'gpt-oss-20b', name: 'gpt-oss 20B', tag: 'gpt-oss:20b', maker: 'OpenAI (open weights)', params: '21B (MoE)', downloadGb: 14, needGb: 16, tier: 'laptop',
    jobs: ['deep', 'secondOpinion'], kind: 'general', good: 'Deeper reasoning on a 32 GB laptop: why two answers differ, what a parameter controls.',
    licence: 'Apache 2.0', licenceClear: true, source: 'https://openai.com/index/introducing-gpt-oss/',
  },
  {
    id: 'devstral-small-2', name: 'Devstral Small 2', tag: 'devstral-small-2', maker: 'Mistral AI', params: '24B', downloadGb: 15, needGb: 20, tier: 'workstation',
    jobs: ['deep', 'secondOpinion'], kind: 'code', good: 'Reading JavaScript bundles and API code, drafting test cases and assertions.',
    licence: 'Apache 2.0', licenceClear: true, source: 'https://mistral.ai/news/devstral-2-vibe-cli/',
  },
  {
    id: 'qwen3-coder-30b', name: 'Qwen3-Coder 30B-A3B', tag: 'qwen3-coder:30b', maker: 'Alibaba Qwen', params: '30B (3B active)', downloadGb: 19, needGb: 24, tier: 'workstation',
    jobs: ['deep'], kind: 'code', good: 'Deep JSON and API comparisons: response differences between users, contract drift. Fast for its size.',
    licence: 'Apache 2.0', licenceClear: true, source: 'https://huggingface.co/Qwen/Qwen3-Coder-30B-A3B-Instruct',
  },
];

/** The tier this computer falls in, from its memory. */
export function tierFor(totalGb: number | undefined): Tier | null {
  if (!totalGb) return null;
  if (totalGb >= 56) return 'workstation';
  if (totalGb >= 20) return 'laptop';
  return 'limited';
}

/** Whether a model fits: its need within about three quarters of memory, leaving room for ScopeLace and the browser. */
export function fits(m: CatalogModel, totalGb: number | undefined): 'fits' | 'tight' | 'too-big' | 'unknown' {
  if (!totalGb) return 'unknown';
  if (m.needGb <= totalGb * 0.6) return 'fits';
  if (m.needGb <= totalGb * 0.8) return 'tight';
  return 'too-big';
}

/** Ollama lists Hugging Face pulls as `hf.co/…:latest`; plain tags may gain `:latest` too. */
export function isInstalled(m: CatalogModel, installed: string[]): string | null {
  return installed.find((x) => x === m.tag || x === `${m.tag}:latest` || x.toLowerCase().startsWith(m.tag.toLowerCase())) ?? null;
}

/** Billions of parameters from a model name (qwen3:8b → 8, llama3.2:3b-instruct → 3, gemma3:270m → 0.27); null when the name does not say. */
export function modelSizeB(name: string | null | undefined): number | null {
  const m = /[:\-_](\d+(?:\.\d+)?)([bm])(?![a-z])/i.exec(name ?? '');
  if (!m) return null;
  const n = Number(m[1]);
  return m[2]!.toLowerCase() === 'm' ? n / 1000 : n;
}

/** A model this small writes weaker ideas: they step aside when a bigger one looked at the same endpoint. */
export const SMALL_MODEL_B = 8;

/**
 * Ideas from small models (8B or less) on an endpoint where a bigger model also
 * left ideas. Ideas from tools, modules or you are never hidden.
 */
export function outweighedIdeas<T extends { id: string; endpointId: string; source: string; model?: string | null }>(ideas: T[]): Set<string> {
  const biggest = new Map<string, number>();
  for (const h of ideas) {
    const b = h.source === 'ai' ? modelSizeB(h.model) : null;
    if (b !== null) biggest.set(h.endpointId, Math.max(biggest.get(h.endpointId) ?? 0, b));
  }
  const out = new Set<string>();
  for (const h of ideas) {
    const b = h.source === 'ai' ? modelSizeB(h.model) : null;
    if (b !== null && b <= SMALL_MODEL_B && (biggest.get(h.endpointId) ?? 0) > b) out.add(h.id);
  }
  return out;
}
