/*
 * What the stored evidence about one operation does not cover yet. Plain
 * facts from recorded traffic and test cases; nothing here guesses at a
 * weakness or says what to change in a request.
 */
export interface GapInput {
  /** Test users that exist, and the ids of those who called this operation ("anonymous" for no credentials). */
  users: { id: string; label: string }[];
  called: string[];
  requests: { status: number; capturedAt: string | null }[];
  cases: { result: string }[];
}

export function evidenceGaps({ users, called, requests, cases }: GapInput): string[] {
  const out: string[] = [];
  if (!requests.length) return ['No request is stored for this operation. That says nothing about whether it works.'];
  const missing = users.filter((u) => !called.includes(u.id)).map((u) => u.label);
  if (!users.length) out.push('No test users are named, so requests cannot be told apart by user.');
  else if (missing.length) out.push(`Never recorded as: ${missing.join(', ')}.`);
  if (!called.includes('anonymous')) out.push('No request without credentials is recorded.');
  if (requests.every((r) => r.status >= 200 && r.status < 300)) out.push('Only successful answers are recorded; no refusal or error to compare with.');
  const untimed = requests.filter((r) => !r.capturedAt).length;
  if (untimed) out.push(`${untimed} of ${requests.length} requests have no verified capture time.`);
  if (!cases.length) out.push('No test card asks a question about it yet.');
  else if (cases.every((c) => c.result === 'not-run')) out.push('Its test cards have no verdict yet.');
  return out;
}
