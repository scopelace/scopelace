import { describe, expect, it } from 'vitest';
import { stepEvidence, storyMarkdown, storyVerdict } from '../src/index.ts';

describe('impact stories', () => {
  it('labels a step by its finding, and refuses refuted ones', () => {
    expect(stepEvidence('confirmed', true)).toBe('demonstrated');
    expect(stepEvidence('confirmed', false)).toBe('confirmed');
    expect(stepEvidence('unverified', true)).toBe('plausible');
    expect(stepEvidence('refuted', true)).toBeNull();
  });

  it('is only as strong as its weakest step', () => {
    expect(storyVerdict(['demonstrated', 'demonstrated']).level).toBe('demonstrated');
    expect(storyVerdict(['demonstrated', 'confirmed']).text).toBe('Every step was confirmed; step 2 has no captured proof.');
    expect(storyVerdict(['demonstrated', 'plausible', 'plausible']).text).toBe('Partly demonstrated: steps 2 and 3 were not shown to work, so the combined impact is a plausible risk.');
    expect(storyVerdict(['plausible']).level).toBe('plausible');
    expect(storyVerdict([]).text).toBe('No steps yet.');
  });

  it('writes each step with its label, so nothing untested reads as fact', () => {
    const md = storyMarkdown('Order data to account takeover', 'How the two findings combine.', [
      { n: 1, title: 'Orders readable by any user', endpoint: 'GET api.shoplab.test/api/orders/{id}', evidence: 'demonstrated', note: 'gives the owner email', findingNumber: 1 },
      { n: 2, title: 'Password reset by email only', endpoint: 'POST api.shoplab.test/api/reset', evidence: 'plausible', note: '', findingNumber: null },
    ]).join('\n');
    expect(md).toContain('*Partly demonstrated: step 2 was not shown to work');
    expect(md).toContain('1. **[Demonstrated]** Orders readable by any user (finding 1), `GET api.shoplab.test/api/orders/{id}`: gives the owner email');
    expect(md).toContain('2. **[Plausible, not demonstrated]** Password reset by email only, `POST api.shoplab.test/api/reset`');
  });
});
