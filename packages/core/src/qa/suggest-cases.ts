/*
 * Proposed test cases for an endpoint, from what is already known about it:
 * the captured traffic (its statuses, inputs, whether it takes a record ID,
 * whether test users were signed in) and, when one was imported, the API
 * documentation (the statuses it promises). A tester picks the ones to keep;
 * the cases are text for a person to run, and nothing is sent anywhere.
 */

export interface SuggestInput {
  endpointId: string | null;
  method: string;
  host: string;
  pathTemplate: string;
  /** Statuses seen in traffic. */
  statuses: number[];
  /** Query and body inputs, by name. */
  params: string[];
  /** The path or an input names one record (an ID). */
  objectRoute: boolean;
  /** Captured with a signed-in test user. */
  signedIn: boolean;
  /** Statuses the API documentation lists ("200", "4XX", "default"). */
  documented?: string[];
  /** Seen in traffic, or only documented. */
  captured: boolean;
}

export type SuggestionKind = 'works' | 'other-user' | 'signed-out' | 'bad-input' | 'unknown-id';

export interface SuggestedCase {
  kind: SuggestionKind;
  endpointId: string | null;
  endpoint: string;
  title: string;
  preconditions: string;
  steps: string[];
  expected: string;
  tags: string;
  /** Where the expectation comes from. */
  basis: 'traffic' | 'documentation' | 'both';
}

const WRITES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const ID_IN_PATH = /\{[^{}]+\}/;

function successStatus(i: SuggestInput): { code: string; from: 'traffic' | 'documentation' } {
  const doc = (i.documented ?? []).find((s) => /^2\d\d$/.test(s));
  if (doc) return { code: doc, from: 'documentation' };
  const seen = i.statuses.filter((s) => s >= 200 && s < 300).sort((a, b) => a - b)[0];
  if (seen) return { code: String(seen), from: 'traffic' };
  return { code: i.method === 'POST' ? '201' : i.method === 'DELETE' ? '204' : '200', from: 'traffic' };
}

/** The refusal the documentation promises, or a sensible pair when it does not say. */
function refusal(i: SuggestInput, wanted: string[], fallback: string): string {
  const doc = (i.documented ?? []).filter((s) => wanted.includes(s));
  return doc.length ? doc.join(' or ') : fallback;
}

export function suggestCases(i: SuggestInput): SuggestedCase[] {
  const method = i.method.toUpperCase();
  const endpoint = `${method} ${i.pathTemplate}`;
  const write = WRITES.has(method);
  const ok = successStatus(i);
  const basis = (fromDoc: boolean): SuggestedCase['basis'] => (fromDoc ? (i.captured ? 'both' : 'documentation') : 'traffic');
  const base = { endpointId: i.endpointId, endpoint };
  const out: SuggestedCase[] = [];
  const signIn = i.signedIn ? 'Signed in as a test user allowed to use it.' : 'A test user allowed to use it.';

  out.push({
    ...base,
    kind: 'works',
    title: write ? `${endpoint}: a valid request is accepted and saved` : `${endpoint}: answers with the expected data`,
    preconditions: signIn,
    steps: [`Send ${endpoint} with valid values${i.params.length ? ` (${i.params.slice(0, 6).join(', ')})` : ''}.`, ...(write ? ['Read the record back and compare it with what you sent.'] : ['Check the fields and values in the answer.'])],
    expected: `${ok.code}${write ? '; the change is saved and shows when read back' : '; the answer has the expected fields and values'}.`,
    tags: 'smoke',
    basis: basis(ok.from === 'documentation'),
  });

  if (i.objectRoute) {
    const code = refusal(i, ['403', '404'], '403 or 404');
    out.push({
      ...base,
      kind: 'other-user',
      title: `${endpoint}: another user's record is refused`,
      preconditions: 'Two test users, each with a record of their own.',
      steps: ['Signed in as user A, find the ID of one of user B’s records.', `Send ${endpoint} as user A with user B’s ID.`],
      expected: `${code}; nothing from user B’s record in the answer${write ? ', and user B’s record unchanged' : ''}.`,
      tags: 'access,regression',
      basis: basis(code !== '403 or 404'),
    });
    if (ID_IN_PATH.test(i.pathTemplate)) {
      const nf = refusal(i, ['404'], '404');
      out.push({
        ...base,
        kind: 'unknown-id',
        title: `${endpoint}: an ID that does not exist answers 404`,
        preconditions: signIn,
        steps: [`Send ${endpoint} with an ID that does not exist (for example 999999999).`],
        expected: `${nf} with a short message; no server error and no internal details.`,
        tags: 'negative',
        basis: basis(nf !== '404' || (i.documented ?? []).includes('404')),
      });
    }
  }

  if (i.signedIn) {
    const code = refusal(i, ['401'], '401');
    out.push({
      ...base,
      kind: 'signed-out',
      title: `${endpoint}: refused without sign-in`,
      preconditions: 'No session: no cookie and no Authorization header.',
      steps: [`Send ${endpoint} with the sign-in cookie or token removed.`],
      expected: `${code}${code === '401' ? ' (or a redirect to sign-in for a page)' : ''}; no data in the answer${write ? ' and nothing changed' : ''}.`,
      tags: 'access',
      basis: basis((i.documented ?? []).includes('401')),
    });
  }

  if (i.params.length && (write || method === 'GET')) {
    const code = refusal(i, ['400', '422'], '400 or 422');
    const field = i.params[0]!;
    out.push({
      ...base,
      kind: 'bad-input',
      title: `${endpoint}: invalid input is refused clearly`,
      preconditions: signIn,
      steps: [`Send it with "${field}" missing.`, `Send it with "${field}" of the wrong type (text for a number, a list for text).`, `Send it with "${field}" far too long (10,000 characters).`],
      expected: `${code} each time, with a message that names the field; no server error${write ? ' and nothing saved' : ''}.`,
      tags: 'validation',
      basis: basis(code !== '400 or 422'),
    });
  }

  return out;
}
