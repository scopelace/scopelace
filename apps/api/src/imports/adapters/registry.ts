import { BadRequestException } from '@nestjs/common';
import {
  UnsafeXmlError,
  looksLikeBurpXml,
  looksLikeCurl,
  looksLikeOpenApi,
  looksLikePostman,
  looksLikeInsomnia,
  parseInsomnia,
  looksLikeBruno,
  parseBruno,
  parseBurpXml,
  parseCurl,
  parseOpenApi,
  parsePostman,
  looksLikeUrlList,
  parseUrlList,
  TOOL_READERS,
} from '@scopelace/core';
import { harAdapter } from './har.adapter';
import type { Adapter, DeclaredAdapter, TrafficAdapter } from './types';

const guard = <T>(label: string, fn: () => T): T => {
  try {
    return fn();
  } catch (err) {
    if (err instanceof BadRequestException) throw err;
    if (err instanceof UnsafeXmlError) throw new BadRequestException(err.message);
    throw new BadRequestException(`Could not read the ${label}: ${err instanceof Error ? err.message : String(err)}`);
  }
};

const burpAdapter: TrafficAdapter = {
  kind: 'traffic',
  id: 'burp-xml',
  label: 'Burp Suite XML ("Save items")',
  detect: (text) => looksLikeBurpXml(text),
  parse: (text) => guard('Burp XML file', () => parseBurpXml(text)),
};

const openApiAdapter: DeclaredAdapter = {
  kind: 'declared',
  id: 'openapi',
  label: 'OpenAPI 3 / Swagger 2 (JSON or YAML)',
  detect: (text, name) => /\.(ya?ml|json)$/i.test(name) && looksLikeOpenApi(text),
  parse: (text) => guard('OpenAPI document', () => parseOpenApi(text)),
};

const postmanAdapter: DeclaredAdapter = {
  kind: 'declared',
  id: 'postman',
  label: 'Postman collection v2',
  detect: (text) => looksLikePostman(text),
  parse: (text) => guard('Postman collection', () => parsePostman(text)),
};

const insomniaAdapter: DeclaredAdapter = {
  kind: 'declared',
  id: 'insomnia',
  label: 'Insomnia export (v4 JSON)',
  detect: (text) => looksLikeInsomnia(text),
  parse: (text) => guard('Insomnia export', () => parseInsomnia(text)),
};
const brunoAdapter: DeclaredAdapter = {
  kind: 'declared',
  id: 'bruno',
  label: 'Bruno collection (JSON export)',
  detect: (text) => looksLikeBruno(text),
  parse: (text) => guard('Bruno collection', () => parseBruno(text)),
};
const curlAdapter: DeclaredAdapter = {
  kind: 'declared',
  id: 'curl',
  label: 'curl commands (text)',
  detect: (text) => looksLikeCurl(text),
  parse: (text) => guard('curl commands', () => parseCurl(text)),
};

const urlListAdapter: DeclaredAdapter = {
  kind: 'declared',
  id: 'url-list',
  label: 'URL list (gau, waybackurls, hakrawler, one URL per line)',
  detect: (text) => looksLikeUrlList(text),
  parse: (text) => guard('URL list', () => parseUrlList(text)),
};

const toolAdapters: TrafficAdapter[] = TOOL_READERS.map((r) => ({
  kind: 'traffic',
  id: r.id,
  label: `${r.label}: ${r.gives}`,
  detect: (text) => r.detect(text),
  parse: (text) => guard(r.label, () => r.parse(text).entries),
  parseTool: (text) => guard(r.label, () => r.parse(text)),
}));

export const ADAPTERS: readonly Adapter[] = [burpAdapter, harAdapter, ...toolAdapters, postmanAdapter, insomniaAdapter, brunoAdapter, openApiAdapter, curlAdapter, urlListAdapter];

export function detectAdapter(text: string, fileName: string): Adapter | undefined {
  return ADAPTERS.find((a) => a.detect(text, fileName));
}
