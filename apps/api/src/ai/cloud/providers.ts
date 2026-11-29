/*
 * The cloud model providers ScopeLace can send to, each with its one fixed
 * address. Nothing else is reachable: a provider is a preset from this list,
 * never a URL typed by the user. Two kinds of connector cover them all:
 * the OpenAI-style chat API (OpenAI, OpenRouter, DeepSeek, Mistral, Groq,
 * Azure OpenAI) and Anthropic's own SDK (Anthropic, Amazon Bedrock, Google
 * Cloud Vertex AI, Microsoft Foundry).
 */

export type PresetId = 'openai' | 'openrouter' | 'deepseek' | 'mistral' | 'groq' | 'azure-openai' | 'anthropic' | 'bedrock' | 'vertex' | 'foundry';
export type Connector = 'openai-style' | 'anthropic';
/** What the provider needs besides a model name. */
export type Needs = 'key' | 'key+resource' | 'aws' | 'gcp';

export interface Preset {
  id: PresetId;
  label: string;
  connector: Connector;
  needs: Needs;
  /** Where the data goes, in words: shown wherever the provider is on. */
  where: (p: { region?: string | undefined; resource?: string | undefined }) => string;
  /** The model to start from, when there is an obvious one. Other providers' names change too often to guess. */
  defaultModel?: string;
  /** For the help text next to the model box. */
  modelHint: string;
}

export const PRESETS: Record<PresetId, Preset> = {
  openai: { id: 'openai', label: 'OpenAI', connector: 'openai-style', needs: 'key', where: () => 'OpenAI, USA', modelHint: 'The model name from your OpenAI account' },
  openrouter: { id: 'openrouter', label: 'OpenRouter', connector: 'openai-style', needs: 'key', where: () => 'OpenRouter, USA, then the provider of the model you pick', modelHint: 'For example anthropic/… or deepseek/…: one key, many models' },
  deepseek: { id: 'deepseek', label: 'DeepSeek', connector: 'openai-style', needs: 'key', where: () => 'DeepSeek, China', modelHint: 'The model name from the DeepSeek platform. Its open models also run locally in Ollama, with nothing sent' },
  mistral: { id: 'mistral', label: 'Mistral AI', connector: 'openai-style', needs: 'key', where: () => 'Mistral AI, EU (France)', modelHint: 'The model name from La Plateforme' },
  groq: { id: 'groq', label: 'Groq', connector: 'openai-style', needs: 'key', where: () => 'Groq, USA', modelHint: 'The model name from GroqCloud' },
  'azure-openai': { id: 'azure-openai', label: 'Azure OpenAI', connector: 'openai-style', needs: 'key+resource', where: (p) => `Your Azure resource ${p.resource ?? ''} (its region)`.replace('  ', ' '), modelHint: 'Your deployment name' },
  anthropic: { id: 'anthropic', label: 'Anthropic', connector: 'anthropic', needs: 'key', where: () => 'Anthropic, USA', defaultModel: 'claude-opus-5-5', modelHint: 'claude-opus-5-5, or claude-sonnet-5-5 / claude-haiku-5-5 for lower cost' },
  bedrock: { id: 'bedrock', label: 'Claude on Amazon Bedrock', connector: 'anthropic', needs: 'aws', where: (p) => `Your AWS account, ${p.region ?? 'its region'}`, defaultModel: 'anthropic.claude-opus-5-5', modelHint: 'anthropic.claude-opus-5-5. Uses your AWS credentials (profile or environment), or a Bedrock API key' },
  vertex: { id: 'vertex', label: 'Claude on Google Cloud Vertex AI', connector: 'anthropic', needs: 'gcp', where: (p) => `Your Google Cloud project, ${p.region ?? 'global'}`, defaultModel: 'claude-opus-5-5', modelHint: 'claude-opus-5-5. Uses your Google Cloud sign-in (gcloud auth application-default login)' },
  foundry: { id: 'foundry', label: 'Claude on Microsoft Foundry', connector: 'anthropic', needs: 'key+resource', where: (p) => `Your Azure Foundry resource ${p.resource ?? ''}`.trim(), defaultModel: 'claude-opus-5-5', modelHint: 'Your deployment name, for example claude-opus-5-5' },
};

export const PRESET_IDS = Object.keys(PRESETS) as PresetId[];

const RESOURCE = /^[a-z0-9][a-z0-9-]{1,62}$/i;
const REGION = /^[a-z0-9-]{2,30}$/;
const PROJECT = /^[a-z][a-z0-9-]{4,62}$/;
export const checkResource = (s: string) => RESOURCE.test(s);
export const checkRegion = (s: string) => REGION.test(s);
export const checkProject = (s: string) => PROJECT.test(s);

/**
 * The one address a provider is called at. For tests only, a loopback
 * address can stand in for all of them (SCOPELACE_TEST_CLOUD_URL): it can
 * never point anywhere off this computer.
 */
export function baseUrlFor(preset: PresetId, p: { region?: string | undefined; resource?: string | undefined }, testUrl?: string): string {
  if (testUrl) return testUrl.replace(/\/$/, '');
  switch (preset) {
    case 'openai': return 'https://api.openai.com/v1';
    case 'openrouter': return 'https://openrouter.ai/api/v1';
    case 'deepseek': return 'https://api.deepseek.com/v1';
    case 'mistral': return 'https://api.mistral.ai/v1';
    case 'groq': return 'https://api.groq.com/openai/v1';
    case 'azure-openai': return `https://${p.resource}.openai.azure.com/openai/v1`;
    case 'anthropic': return 'https://api.anthropic.com';
    case 'bedrock': return `https://bedrock-mantle.${p.region}.api.aws/anthropic`;
    case 'vertex':
      if (p.region === 'global' || !p.region) return 'https://aiplatform.googleapis.com/v1';
      if (p.region === 'us' || p.region === 'eu') return `https://aiplatform.${p.region}.rep.googleapis.com/v1`;
      return `https://${p.region}-aiplatform.googleapis.com/v1`;
    case 'foundry': return `https://${p.resource}.services.ai.azure.com/anthropic`;
  }
}

/** Known prices (USD per million tokens) for the default models, so spend can be counted without typing them. */
export const KNOWN_PRICES: Record<string, { in: number; out: number }> = {
  'claude-opus-5-5': { in: 4, out: 20 },
  'anthropic.claude-opus-5-5': { in: 4, out: 20 },
  'claude-sonnet-5-5': { in: 2, out: 10 },
  'anthropic.claude-sonnet-5-5': { in: 2, out: 10 },
  'claude-haiku-5-5': { in: 0.1, out: 0.5 },
  'anthropic.claude-haiku-5-5': { in: 0.1, out: 0.5 },
};

/** The jobs a program can send to a cloud model. Drafting a scope from a policy stays local: it runs before a program exists. */
export const CLOUD_JOBS = ['review', 'ask', 'triage', 'rules'] as const;
export type CloudJob = (typeof CLOUD_JOBS)[number];
export const JOB_LABEL: Record<CloudJob, string> = {
  review: 'Review a finding',
  ask: 'Ask about a request',
  triage: 'Look at endpoints for ideas (many calls)',
  rules: 'Draft watch rules',
};
