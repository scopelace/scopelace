import { z } from 'zod';

/**
 * The subset of HAR 1.2 that ScopeLace reads. Unknown fields are kept
 * (looseObject) because browsers and proxies add their own.
 * Imported files are untrusted: size limits apply before parsing (Step 3).
 */

const NameValue = z.looseObject({ name: z.string(), value: z.string() });

export const HarRequest = z.looseObject({
  method: z.string().min(1),
  url: z.url(),
  httpVersion: z.string().optional(),
  headers: z.array(NameValue),
  queryString: z.array(NameValue).optional(),
  cookies: z.array(NameValue).optional(),
  postData: z
    .looseObject({ mimeType: z.string(), text: z.string().optional() })
    .optional(),
});

export const HarResponse = z.looseObject({
  status: z.number().int().min(0).max(999),
  statusText: z.string().optional(),
  headers: z.array(NameValue),
  cookies: z.array(NameValue).optional(),
  content: z.looseObject({
    mimeType: z.string().optional(),
    size: z.number().optional(),
    text: z.string().optional(),
    encoding: z.string().optional(),
  }),
});

export const HarEntry = z.looseObject({
  startedDateTime: z.iso.datetime({ offset: true }),
  time: z.number().min(0),
  request: HarRequest,
  response: HarResponse,
});

export const Har = z.looseObject({
  log: z.looseObject({
    version: z.string(),
    creator: z.looseObject({ name: z.string(), version: z.string() }),
    entries: z.array(HarEntry),
  }),
});

export type Har = z.infer<typeof Har>;
export type HarEntry = z.infer<typeof HarEntry>;
