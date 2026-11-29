import { BadRequestException } from '@nestjs/common';
import { Har, type HarEntry } from '@scopelace/core';
import { rethrowAsBadRequest } from '../../common/zod-error';
import type { TrafficAdapter } from './types';

export const harAdapter: TrafficAdapter = {
  kind: 'traffic',
  id: 'har',
  label: 'HAR 1.2 (browsers, Caido, Burp, ZAP, mitmproxy)',
  detect(text, fileName) {
    if (/\.har$/i.test(fileName)) return true;
    const head = text.slice(0, 4096);
    return /^\s*\{/.test(head) && /"log"\s*:/.test(head) && /"entries"\s*:/.test(text);
  },
  parse(text): HarEntry[] {
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new BadRequestException('The file is not valid JSON');
    }
    try {
      return Har.parse(json).log.entries;
    } catch (err) {
      rethrowAsBadRequest(err, 'HAR file');
    }
  },
};
