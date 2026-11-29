/*
 * The tags that rank an endpoint ("object ID in the path", "part of a
 * credential flow") in plain words: what each means and what to check, with
 * the names QA teams use. A tag nobody explained here is shown as it is.
 */

export interface ReasonText {
  /** The tag as shown: the QA name in QA mode. */
  label: string;
  /** One or two sentences: what it means and what to check. */
  why: string;
}

const n = (r: string) => Number(/^(\d+)/.exec(r)?.[1] ?? /(\d+)/.exec(r)?.[1] ?? 0);
const s = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

const RULES: { test: RegExp; text: (r: string, qa: boolean) => ReasonText }[] = [
  {
    test: /^(object ID in the path|takes an object ID)$/,
    text: (r, qa) => ({ label: qa ? 'record ID in the URL' : r, why: 'The request names one record, such as an order or a task. Check that a user only reaches their own: send it with another user’s ID and expect 403 or 404.' }),
  },
  {
    test: /^([A-Z]+ changes state|GraphQL mutation)$/,
    text: (r, qa) => ({ label: qa ? 'changes data' : r, why: 'It creates, changes or deletes data. Check who is allowed to do it, and that missing or wrong input is refused without changing anything.' }),
  },
  {
    test: /^introspection is enabled$/,
    text: (r) => ({ label: r, why: 'The GraphQL API describes its whole schema to anyone who asks. It is usually switched off outside development.' }),
  },
  {
    test: /^shares IDs with \d+ endpoints?$/,
    text: (r, qa) => {
      const k = n(r);
      return { label: qa ? `linked to ${s(k, 'endpoint')}` : r, why: `IDs this endpoint returns are used by ${s(k, 'other endpoint')}, so a mistake here spreads. Check those endpoints accept only the user’s own IDs.` };
    },
  },
  {
    test: /^part of a credential flow$/,
    text: (r, qa) => ({ label: qa ? 'sign-in token involved' : r, why: 'It gives out or accepts a sign-in token or key. Check that a missing, expired or another user’s token is refused.' }),
  },
  {
    test: /^sensitive name$/,
    text: (r, qa) => ({ label: qa ? 'important area' : r, why: 'The path has a word such as admin, export, password, payment, role or invite. Endpoints like these usually guard something valuable, so they deserve a closer look.' }),
  },
  {
    test: /^\d+ parameters?$/,
    text: (r, qa) => {
      const k = n(r);
      return { label: qa ? s(k, 'input') : r, why: `It takes ${s(k, 'input')}. Each one is a place to check validation: missing, wrong type, empty, too long or out of range should be refused clearly.` };
    },
  },
  {
    test: /^several users reach the same object route$/,
    text: (r, qa) => ({ label: qa ? 'several users use it' : r, why: 'Different test users called this same route. Compare what each one got back: one may see or change another’s data.' }),
  },
  {
    test: /^only one test user called it( so far)?$/,
    text: (r, qa) => ({ label: qa ? 'one user only so far' : r, why: 'Only one of your test accounts has used it, so you cannot tell yet whether access is enforced. Call it as a second account.' }),
  },
  {
    test: /^answers without credentials too$/,
    text: (r, qa) => ({ label: qa ? 'works signed out' : r, why: 'It answered a request with no sign-in. Check that this is intended for what it returns.' }),
  },
  {
    test: /^allowed for some users, denied for others$/,
    text: (r, qa) => ({ label: qa ? 'access differs by user' : r, why: 'Some users were allowed and some refused, a sign that access is enforced. Check the rule matches each role.' }),
  },
  {
    test: /^\d+ hypothes[ie]s to verify$/,
    text: (r, qa) => {
      const k = n(r);
      return { label: qa ? s(k, 'idea') + ' to check' : r, why: `${s(k, 'unverified idea')} point here, from the model, your tools or you. None counts until someone reproduces it.` };
    },
  },
  {
    test: /^\d+ open leads?$/,
    text: (r) => ({ label: r, why: `Your tools (scanners, fuzzers) left ${s(n(r), 'lead')} on this endpoint to look at.` }),
  },
];

export function explainReason(reason: string, qa = false): ReasonText {
  const rule = RULES.find((x) => x.test.test(reason));
  return rule ? rule.text(reason, qa) : { label: reason, why: '' };
}

export const SCORE_WHY = 'How much this endpoint is worth testing next: each tag adds to it, more for the ones that most often hide a bug. A ranking to start from, not a verdict.';
