/**
 * Impact stories: findings the researcher put in order to show what they
 * allow together. ScopeLace does not propose steps; it labels each one by
 * the evidence behind it, so a report never presents an untested step as
 * fact.
 */

export type StepEvidence = 'demonstrated' | 'confirmed' | 'plausible';

/** A step's label from its finding: refuted findings cannot be part of a story (null). */
export function stepEvidence(status: string, hasProof: boolean): StepEvidence | null {
  if (status === 'confirmed') return hasProof ? 'demonstrated' : 'confirmed';
  if (status === 'unverified') return 'plausible';
  return null;
}

export const STEP_LABEL: Record<StepEvidence, string> = {
  demonstrated: 'Demonstrated',
  confirmed: 'Confirmed by hand',
  plausible: 'Plausible, not demonstrated',
};

export interface StoryVerdict {
  level: 'demonstrated' | 'confirmed' | 'partly' | 'plausible';
  text: string;
}

const list = (ns: number[]) => (ns.length === 1 ? `step ${ns[0]}` : `steps ${ns.slice(0, -1).join(', ')} and ${ns[ns.length - 1]}`);

/** The story as a whole: only as strong as its weakest step, said in plain words. */
export function storyVerdict(levels: StepEvidence[]): StoryVerdict {
  const at = (l: StepEvidence) => levels.flatMap((x, i) => (x === l ? [i + 1] : []));
  const plausible = at('plausible');
  const confirmed = at('confirmed');
  if (levels.length === 0) return { level: 'plausible', text: 'No steps yet.' };
  if (plausible.length === levels.length) return { level: 'plausible', text: 'Not demonstrated: no step was shown to work.' };
  if (plausible.length) return { level: 'partly', text: `Partly demonstrated: ${list(plausible)} ${plausible.length === 1 ? 'was' : 'were'} not shown to work, so the combined impact is a plausible risk.` };
  if (confirmed.length) return { level: 'confirmed', text: `Every step was confirmed; ${list(confirmed)} ${confirmed.length === 1 ? 'has' : 'have'} no captured proof.` };
  return { level: 'demonstrated', text: 'Demonstrated end to end: every step has captured proof.' };
}

export interface StoryStepView {
  n: number;
  title: string;
  endpoint: string;
  evidence: StepEvidence;
  note: string;
  /** The finding's number in the report, when it is a confirmed finding. */
  findingNumber: number | null;
}

export function storyMarkdown(title: string, summary: string | null, steps: StoryStepView[]): string[] {
  const v = storyVerdict(steps.map((s) => s.evidence));
  const lines = [`### ${title}`, '', `*${v.text}*`, ''];
  if (summary) lines.push(summary, '');
  for (const s of steps) {
    const ref = s.findingNumber !== null ? ` (finding ${s.findingNumber})` : '';
    lines.push(`${s.n}. **[${STEP_LABEL[s.evidence]}]** ${s.title}${ref}, \`${s.endpoint}\`${s.note ? `: ${s.note}` : ''}`);
  }
  lines.push('');
  return lines;
}
