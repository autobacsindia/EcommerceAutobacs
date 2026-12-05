/**
 * Year-end survey flow: "Never" skips the rest of a person, the payload carries
 * only answers (no identity), required ratings gate the send, and the survey path
 * check that keeps recorders and site chrome off the page.
 */
import {
  STEPS,
  emptyAnswers,
  firstMissing,
  isAnswered,
  nextIndex,
  prevIndex,
  toPayload,
  type Answers,
} from './surveyContent';
import { isSurveyPath } from './surveyPath';

const idx = (id: string) => STEPS.findIndex((s) => s.id === id);

function complete(): Answers {
  const a = emptyAnswers();
  a.company = { overall: 4, missionClarity: 3, best: ' Team ', change: '', recommend: 8 };
  for (const k of ['herald', 'shyam', 'pathum', 'sachin'] as const) {
    a.people[k] = { frequency: 'weekly', supportive: 4, reliable: 5, best: 'x', better: '' };
  }
  return a;
}

describe('flow', () => {
  it('starts with the intro, then the company, then each person in order, then review', () => {
    expect(STEPS[0].kind).toBe('intro');
    expect(STEPS[STEPS.length - 1].kind).toBe('review');
    const personIntros = STEPS.filter((s) => s.kind === 'person').map((s) => s.chapter);
    expect(personIntros).toEqual(['herald', 'shyam', 'pathum', 'sachin']);
    expect(STEPS.filter((s) => s.chapter === 'company')).toHaveLength(5);
    for (const k of ['herald', 'shyam', 'pathum', 'sachin']) expect(STEPS.filter((s) => s.chapter === k)).toHaveLength(6);
  });

  it('"Never" jumps from that person straight to the next person', () => {
    const a = complete();
    a.people.shyam.frequency = 'never';
    expect(STEPS[nextIndex(idx('shyam-freq'), a)].id).toBe('pathum-intro');
    expect(STEPS[prevIndex(idx('pathum-intro'), a)].id).toBe('shyam-freq');
  });

  it('"Never" on the last person jumps to review', () => {
    const a = complete();
    a.people.sachin.frequency = 'never';
    expect(STEPS[nextIndex(idx('sachin-freq'), a)].id).toBe('review');
  });

  it('otherwise walks every question', () => {
    const a = complete();
    expect(STEPS[nextIndex(idx('herald-freq'), a)].id).toBe('herald-supportive');
  });

  it('text answers are optional; ratings are required', () => {
    const a = emptyAnswers();
    expect(isAnswered(STEPS[idx('c-best')], a)).toBe(true);
    expect(isAnswered(STEPS[idx('c-overall')], a)).toBe(false);
    expect(isAnswered(STEPS[idx('herald-freq')], a)).toBe(false);
    expect(isAnswered(STEPS[idx('herald-reliable')], a)).toBe(false);
  });

  it('firstMissing finds an unanswered rating, ignoring skipped people', () => {
    const a = complete();
    expect(firstMissing(a)).toBe(-1);
    a.people.pathum = { frequency: 'never', best: '', better: '' };
    expect(firstMissing(a)).toBe(-1);
    a.company.recommend = undefined;
    expect(STEPS[firstMissing(a)].id).toBe('c-recommend');
  });
});

describe('payload', () => {
  it('carries only answers and the device token, trimmed', () => {
    const p = toPayload(complete(), 'tok_1234567890abcdef');
    expect(Object.keys(p).sort()).toEqual(['company', 'deviceToken', 'people']);
    expect(p.company.best).toBe('Team');
    expect(p.people.map((x) => x.key)).toEqual(['herald', 'shyam', 'pathum', 'sachin']);
  });

  it('a "Never" person sends only the frequency, even if ratings were given earlier', () => {
    const a = complete();
    a.people.herald.frequency = 'never';
    expect(toPayload(a, 'tok_1234567890abcdef').people[0]).toEqual({ key: 'herald', frequency: 'never' });
  });
});

describe('isSurveyPath', () => {
  it.each(['/thank-you-2026', '/thank-you-2026/', '/thank-you-2026/x'])('matches %s', (p) => expect(isSurveyPath(p)).toBe(true));
  it.each(['/', '/thank-you', '/thank-you-20267', null, undefined])('ignores %s', (p) => expect(isSurveyPath(p)).toBe(false));
});
