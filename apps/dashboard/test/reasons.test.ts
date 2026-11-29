import { describe, expect, it } from 'vitest';
import { explainReason } from '../src/lib/reasons';

// Every tag the server's ranking (insight.service) can produce.
const TAGS = [
  'object ID in the path', 'takes an object ID', 'PATCH changes state', 'GraphQL mutation', 'introspection is enabled',
  'shares IDs with 1 endpoint', 'shares IDs with 9 endpoints', 'part of a credential flow', 'sensitive name', '1 parameter', '3 parameters',
  'several users reach the same object route', 'only one test user called it so far', 'answers without credentials too',
  'allowed for some users, denied for others', '1 hypothesis to verify', '2 hypotheses to verify', '1 open lead', '4 open leads',
];

describe('ranking tags in plain words', () => {
  it('explains every tag the ranking produces', () => {
    for (const t of TAGS) expect(explainReason(t).why, t).not.toBe('');
  });

  it('uses QA names in QA mode, with the numbers kept', () => {
    expect(explainReason('PATCH changes state', true).label).toBe('changes data');
    expect(explainReason('3 parameters', true)).toMatchObject({ label: '3 inputs' });
    expect(explainReason('shares IDs with 1 endpoint', true).label).toBe('linked to 1 endpoint');
    expect(explainReason('2 hypotheses to verify', true).label).toBe('2 ideas to check');
    expect(explainReason('PATCH changes state').label).toBe('PATCH changes state');
  });

  it('shows an unknown tag as it is', () => {
    expect(explainReason('something new')).toEqual({ label: 'something new', why: '' });
  });
});
