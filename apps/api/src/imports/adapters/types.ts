import type { DeclaredEndpoint, HarEntry, ToolResults } from '@scopelace/core';

/**
 * Traffic adapters turn a format into HAR entries (the shared record);
 * declared adapters turn documentation into endpoint declarations. New
 * formats are added here; nothing else changes.
 */
export interface TrafficAdapter {
  kind: 'traffic';
  id: string;
  label: string;
  /** Cheap check on the file name and text; must not throw. */
  detect(text: string, fileName: string): boolean;
  /** Parse untrusted text; throws on invalid input. */
  parse(text: string): HarEntry[];
  /** Tool result files also carry findings (nuclei, ZAP); they become unverified hypotheses. */
  parseTool?(text: string): ToolResults;
}

export interface DeclaredAdapter {
  kind: 'declared';
  id: string;
  label: string;
  detect(text: string, fileName: string): boolean;
  parse(text: string): DeclaredEndpoint[];
}

export type Adapter = TrafficAdapter | DeclaredAdapter;
