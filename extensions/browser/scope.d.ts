// Types for scope.js, so ScopeLace's core tests can check the extension's rules agree with its own.
export interface HostPattern { host: string; wildcard: boolean; path: string }
export function parsePatterns(text: string): HostPattern[];
export function inScope(url: string, include: HostPattern[], exclude?: HostPattern[], scopelaceOrigin?: string): boolean;
export function harOf(entries: unknown[], version: string): { log: { version: string; creator: { name: string; version: string }; entries: unknown[] } };
export const TELEMETRY_HOSTS: string[];
export function noiseKind(entry: { request: { url: string; method: string; headers?: { name: string; value: string }[] }; response?: { headers?: { name: string; value: string }[]; content?: { mimeType?: string } } }): 'static' | 'telemetry' | 'preflight' | null;
