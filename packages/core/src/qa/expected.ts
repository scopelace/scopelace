/*
 * The status a test case expects, read from its expected-result text
 * ("Status: 403 or 404", "The server answers 2xx"). Only codes named after
 * "status", "answers", "returns" or "responds with" count, so other numbers
 * in the sentence are never taken for a status.
 */
const AFTER = /(?:status(?:es)?|answers?|returns?|responds? with)\s*(?:code\s*)?(?::\s*)?((?:[1-5](?:\d\d|xx))(?:\s*(?:,|\/|\bor\b)\s*(?:[1-5](?:\d\d|xx)))*)/gi;

export function expectedStatuses(text: string | null | undefined): string[] {
  const found = [...(text ?? '').matchAll(AFTER)].flatMap((m) => m[1]!.toLowerCase().match(/[1-5](?:\d\d|xx)/g) ?? []);
  return [...new Set(found)];
}

/** Whether a recorded status is one of the expected ones; null when the case names none, or no response was recorded. */
export function meetsExpected(expected: string[], status: number): boolean | null {
  if (!expected.length || status <= 0) return null;
  return expected.some((e) => (e.endsWith('xx') ? Math.floor(status / 100) === Number(e[0]) : status === Number(e)));
}
