/**
 * Year-End 2026 staff survey — wording and flow. Question text is the owner's,
 * word for word; the answer keys match Back-end/server/config/yearEndSurvey.js.
 */

export const SURVEY_ENDPOINT = '/surveys/year-end-2026';

export const INTRO_TITLE = 'Year-End 2026: Thank You 🙏';
export const INTRO_PARAGRAPHS = [
  'This year had its highs and its lows, and you stayed through all of it. That means a lot.',
  "We're doing really well on our 2031 mission, and it's because of every one of you.",
  "Before we head into 2027, we'd like to hear how your year actually went: what worked, what didn't, and how we can be better for you.",
  "It takes about 5 minutes. It's completely anonymous, so please be honest.",
  "Thank you for this year. Let's make the next one bigger. 🚀",
];

export type PersonKey = 'herald' | 'shyam' | 'pathum' | 'sachin';
export type Frequency = 'daily' | 'weekly' | 'rarely' | 'never';

export interface SurveyPerson {
  key: PersonKey;
  name: string;
  photo: string;
  /** Job title, shown under the photo on the results cards. */
  role: string;
  /** Light page wash + strong accent for this person's chapter. */
  theme: Theme;
}

export interface Theme {
  from: string;
  to: string;
  accent: string;
  soft: string;
}

export const COMPANY_THEME: Theme = { from: '#E6F2FD', to: '#FFFFFF', accent: '#1A6FB5', soft: '#CFE6FA' };
export const INTRO_THEME: Theme = { from: '#FFFFFF', to: '#EAF4FD', accent: '#3B9EE8', soft: '#D7EBFB' };
export const DONE_THEME: Theme = { from: '#FFF7E6', to: '#FFFFFF', accent: '#E07B00', soft: '#FFE7BF' };

export const SURVEY_PEOPLE: SurveyPerson[] = [
  { key: 'herald', name: 'Herald', photo: '/images/survey/herald.webp', role: 'Executive Officer', theme: { from: '#E4F7EC', to: '#FFFFFF', accent: '#0B7A3E', soft: '#C7EED6' } },
  { key: 'shyam', name: 'Shyam', photo: '/images/survey/shyam.webp', role: 'Senior Procurement', theme: { from: '#FFF1DE', to: '#FFFFFF', accent: '#C2620A', soft: '#FFE0B8' } },
  { key: 'pathum', name: 'Pathum', photo: '/images/survey/pathum.webp', role: 'Executive Director', theme: { from: '#FDE8F0', to: '#FFFFFF', accent: '#C2255C', soft: '#FACCDD' } },
  { key: 'sachin', name: 'Sachin', photo: '/images/survey/sachin.webp', role: 'Founding Director', theme: { from: '#EEEAFF', to: '#FFFFFF', accent: '#5F3DC4', soft: '#DCD3FF' } },
];

export const FREQUENCIES: { value: Frequency; label: string; emoji: string }[] = [
  { value: 'daily', label: 'Daily', emoji: '🔥' },
  { value: 'weekly', label: 'Weekly', emoji: '📅' },
  { value: 'rarely', label: 'Rarely', emoji: '🌙' },
  { value: 'never', label: 'Never', emoji: '🚫' },
];

export const TEXT_MAX = 1500;

export interface PersonAnswers {
  frequency?: Frequency;
  supportive?: number;
  reliable?: number;
  best: string;
  better: string;
}

export interface Answers {
  company: { overall?: number; missionClarity?: number; best: string; change: string; recommend?: number };
  people: Record<PersonKey, PersonAnswers>;
}

export const emptyAnswers = (): Answers => ({
  company: { best: '', change: '' },
  people: {
    herald: { best: '', better: '' },
    shyam: { best: '', better: '' },
    pathum: { best: '', better: '' },
    sachin: { best: '', better: '' },
  },
});

// ── Steps ────────────────────────────────────────────────────────────────────

export type ScaleLabels = [string, string];

export type Step =
  | { id: string; chapter: 'intro'; kind: 'intro' }
  | { id: string; chapter: 'company'; kind: 'stars'; field: 'overall'; question: string }
  | { id: string; chapter: 'company'; kind: 'scale'; field: 'missionClarity'; question: string; labels: ScaleLabels }
  | { id: string; chapter: 'company'; kind: 'text'; field: 'best' | 'change'; question: string; placeholder: string }
  | { id: string; chapter: 'company'; kind: 'nps'; field: 'recommend'; question: string }
  | { id: string; chapter: PersonKey; kind: 'person' }
  | { id: string; chapter: PersonKey; kind: 'frequency'; question: string }
  | { id: string; chapter: PersonKey; kind: 'scale'; field: 'supportive' | 'reliable'; question: string; labels: ScaleLabels }
  | { id: string; chapter: PersonKey; kind: 'text'; field: 'best' | 'better'; question: string; placeholder: string }
  | { id: string; chapter: 'review'; kind: 'review' };

export const STEPS: Step[] = [
  { id: 'intro', chapter: 'intro', kind: 'intro' },
  { id: 'c-overall', chapter: 'company', kind: 'stars', field: 'overall', question: 'Overall, how was your year at Roavion / Autobacs?' },
  {
    id: 'c-mission', chapter: 'company', kind: 'scale', field: 'missionClarity',
    question: 'How clear is the 2031 mission to you, and your part in it?', labels: ['Not clear', 'Crystal clear'],
  },
  { id: 'c-best', chapter: 'company', kind: 'text', field: 'best', question: 'Best thing about working here this year?', placeholder: 'The people, a win, something you learned…' },
  { id: 'c-change', chapter: 'company', kind: 'text', field: 'change', question: 'One thing the company should change in 2027?', placeholder: 'Be as honest as you like…' },
  { id: 'c-recommend', chapter: 'company', kind: 'nps', field: 'recommend', question: 'How likely are you to recommend Roavion as a workplace?' },
  ...SURVEY_PEOPLE.flatMap<Step>((p) => [
    { id: `${p.key}-intro`, chapter: p.key, kind: 'person' },
    { id: `${p.key}-freq`, chapter: p.key, kind: 'frequency', question: `How often did you work with ${p.name} this year?` },
    {
      id: `${p.key}-supportive`, chapter: p.key, kind: 'scale', field: 'supportive',
      question: `How supportive was ${p.name} when you needed help?`, labels: ['Not at all', 'Always there'],
    },
    {
      id: `${p.key}-reliable`, chapter: p.key, kind: 'scale', field: 'reliable',
      question: `How reliable is ${p.name} at following through on what they commit to?`, labels: ['Rarely', 'Every time'],
    },
    { id: `${p.key}-best`, chapter: p.key, kind: 'text', field: 'best', question: `Best thing about working with ${p.name}?`, placeholder: 'Something they do really well…' },
    { id: `${p.key}-better`, chapter: p.key, kind: 'text', field: 'better', question: `One thing ${p.name} could do better?`, placeholder: 'Kind, honest, specific…' },
  ]),
  { id: 'review', chapter: 'review', kind: 'review' },
];

/** Chapters shown as the story bars across the top. */
export const CHAPTERS: { key: 'company' | PersonKey; label: string }[] = [
  { key: 'company', label: 'Company' },
  ...SURVEY_PEOPLE.map((p) => ({ key: p.key, label: p.name })),
];

const isPersonKey = (c: string): c is PersonKey => SURVEY_PEOPLE.some((p) => p.key === c);

/** A step is skipped when its person was answered "Never" (only the frequency question stays). */
export function isSkipped(step: Step, answers: Answers): boolean {
  if (!isPersonKey(step.chapter)) return false;
  if (step.kind === 'person' || step.kind === 'frequency') return false;
  return answers.people[step.chapter].frequency === 'never';
}

export function nextIndex(from: number, answers: Answers): number {
  let i = from + 1;
  while (i < STEPS.length - 1 && isSkipped(STEPS[i], answers)) i += 1;
  return Math.min(i, STEPS.length - 1);
}

export function prevIndex(from: number, answers: Answers): number {
  let i = from - 1;
  while (i > 0 && isSkipped(STEPS[i], answers)) i -= 1;
  return Math.max(i, 0);
}

/** Is the step's required answer given? Text answers are optional. */
export function isAnswered(step: Step, answers: Answers): boolean {
  switch (step.kind) {
    case 'stars':
    case 'nps':
      return answers.company[step.field] !== undefined;
    case 'scale':
      return isPersonKey(step.chapter)
        ? answers.people[step.chapter][step.field as 'supportive' | 'reliable'] !== undefined
        : answers.company.missionClarity !== undefined;
    case 'frequency':
      return answers.people[step.chapter].frequency !== undefined;
    default:
      return true;
  }
}

/** First step whose required answer is missing (the review screen sends people back to it). */
export function firstMissing(answers: Answers): number {
  return STEPS.findIndex((s) => !isSkipped(s, answers) && !isAnswered(s, answers));
}

/** The exact body the API accepts — nothing else leaves the phone. */
export function toPayload(answers: Answers, deviceToken: string) {
  const c = answers.company;
  return {
    deviceToken,
    company: {
      overall: c.overall,
      missionClarity: c.missionClarity,
      best: c.best.trim(),
      change: c.change.trim(),
      recommend: c.recommend,
    },
    people: SURVEY_PEOPLE.map(({ key }) => {
      const p = answers.people[key];
      if (p.frequency === 'never') return { key, frequency: 'never' as const };
      return { key, frequency: p.frequency, supportive: p.supportive, reliable: p.reliable, best: p.best.trim(), better: p.better.trim() };
    }),
  };
}

export function themeFor(step: Step): Theme {
  if (step.chapter === 'intro') return INTRO_THEME;
  if (step.chapter === 'company') return COMPANY_THEME;
  if (step.chapter === 'review') return DONE_THEME;
  return SURVEY_PEOPLE.find((p) => p.key === step.chapter)!.theme;
}
