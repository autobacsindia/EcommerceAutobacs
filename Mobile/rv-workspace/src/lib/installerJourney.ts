/**
 * The installer journey on the phone: the words, what each step asks for, and what is
 * still missing before it is sent. Pure, tested in tests/installerJourney.test.ts. The
 * server checks every one of these again, and decides whose step it is (`can`).
 */
import { formatDay } from './dates';
import type { InstallerJourney, InstallerSearch, InstallerStep, InstallerTab, OrderInstaller } from '../api/ops';

export const TEAM: Record<string, string> = { operations: 'Operations', sales: 'GTM', procurement: 'Procurement' };
export const MAX_PHOTOS = 8;

/** The buttons, in the order the work happens. */
export const STEP_BUTTONS: { step: InstallerStep; text: string; danger?: boolean }[] = [
  { step: 'customer', text: 'Add the customer’s date' },
  { step: 'agree', text: 'Confirm date with installer' },
  { step: 'ask', text: 'Ask GTM for another date' },
  { step: 'before', text: 'Check before dispatch' },
  { step: 'arrived', text: 'Delivered to the installer' },
  { step: 'after', text: 'Check with the installer' },
  { step: 'resolve', text: 'Close the problem' },
  { step: 'fitted', text: 'Installation completed' },
  { step: 'handover', text: 'Vehicle delivered to customer' },
  { step: 'problem', text: 'Report a product problem', danger: true },
  { step: 'release', text: 'Allow sending to the garage now', danger: true },
  { step: 'undo', text: 'Take back the last step' },
];

/** On an order in the life cycle the first check is made when the product reaches us. */
export const stepButton = (b: { step: InstallerStep; text: string }, j: InstallerJourney) => (b.step === 'before' && j.lifeCycle ? 'Check the product' : b.text);
export const stepTitle = (step: InstallerStep, j: InstallerJourney) => (step === 'before' && j.lifeCycle ? 'Check the product now that it has reached us' : STEP_FORMS[step].title);

type StepForm = { title: string; save: string; words: string; said: string; date?: string; checklist?: boolean; photos?: boolean; how?: boolean; must?: boolean; danger?: boolean };
export const STEP_FORMS: Record<InstallerStep, StepForm> = {
  customer: { title: 'When can the customer come?', save: 'Save the date', date: 'Date the customer agreed to', words: 'Note (optional)', said: 'The customer’s date is saved' },
  ask: { title: 'Ask GTM for another date', save: 'Ask GTM', words: 'Why, and which days suit the installer', must: true, said: 'GTM has been asked for another date' },
  agree: { title: 'Confirm the date with the installer', save: 'The installer agreed', words: 'Note (optional)', said: 'The date is confirmed' },
  before: { title: 'Check the product before dispatch', save: 'Save the check', checklist: true, photos: true, words: 'Note', said: 'The check is saved' },
  release: { title: 'Allow sending to the garage now', save: 'Allow it', words: 'Why it may go without the usual steps. Everyone on the order can read this', must: true, danger: true, said: 'The product may go to the garage now' },
  arrived: { title: 'Product delivered to the installer', save: 'Mark as delivered', date: 'Date it arrived', words: 'Who received it (optional)', said: 'Marked as delivered to the installer' },
  after: { title: 'Check the product with the installer', save: 'Save the check', checklist: true, photos: true, words: 'Note', said: 'The check is saved' },
  problem: { title: 'Report a problem with the product', save: 'Report the problem', photos: true, words: 'What is wrong', must: true, danger: true, said: 'The problem is reported' },
  resolve: { title: 'Close the problem', save: 'Close the problem', how: true, words: 'What was decided, and with whom', must: true, said: 'The problem is closed' },
  fitted: { title: 'Installation completed', save: 'Mark as completed', date: 'Date it was completed', words: 'Note (optional)', said: 'The installation is completed' },
  handover: { title: 'Vehicle delivered to the customer', save: 'Mark as delivered', date: 'Date the customer got it back', words: 'Note (optional)', said: 'The vehicle is back with the customer' },
  undo: { title: 'Take back the last step', save: 'Take it back', words: 'Why', must: true, danger: true, said: 'The last step was taken back' },
};

export type StepDraft = { date: string; note: string; answers: Record<string, 'ok' | 'problem'>; how: string; skipped: boolean; photos: number };
export const emptyDraft = (step: InstallerStep, today: string): StepDraft => ({
  date: STEP_FORMS[step].date && step !== 'customer' ? today : '', note: '', answers: {}, how: '', skipped: false, photos: 0,
});

/** The product has already left: only the reason it was not checked can still be written. */
export const onlyReason = (step: InstallerStep, j: InstallerJourney) => step === 'before' && !!j.arrived;
export const isSkipped = (step: InstallerStep, j: InstallerJourney, d: StepDraft) => step === 'before' && (d.skipped || onlyReason(step, j));
export const isBad = (d: StepDraft) => Object.values(d.answers).includes('problem');

/** What is still missing, in the words shown under the form; '' when it can be sent. */
export function stepMissing(step: InstallerStep, j: InstallerJourney, d: StepDraft): string {
  const f = STEP_FORMS[step];
  const skipped = isSkipped(step, j, d);
  const checking = !!f.checklist && !skipped;
  const bad = checking && isBad(d);
  if (f.date && !d.date) return 'Choose a date.';
  if (checking && j.checklist.some(({ key }) => !d.answers[key])) return 'Answer every line of the checklist.';
  if (f.how && !d.how) return 'Choose how the problem was settled.';
  if ((f.must || skipped || bad) && !d.note.trim()) return bad ? 'Write what is wrong with the product.' : 'Write the reason.';
  if ((bad || step === 'problem') && !d.photos) return 'Add at least one photo of the problem.';
  if (checking && !d.photos && !d.note.trim()) return 'Add a photo of the product, or write why there is none.';
  return '';
}

/** What is sent for one step, as the server's form fields. */
export function stepBody(step: InstallerStep, j: InstallerJourney, d: StepDraft): Record<string, string> {
  const f = STEP_FORMS[step];
  const skipped = isSkipped(step, j, d);
  return {
    note: d.note.trim(),
    ...(f.date ? { date: d.date } : {}),
    ...(step === 'agree' ? { date: j.customer?.date ?? '' } : {}),
    ...(f.checklist && !skipped ? { answers: JSON.stringify(d.answers) } : {}),
    ...(skipped ? { skipped: 'true' } : {}),
    ...(f.how ? { how: d.how } : {}),
    ...(step === 'undo' ? { what: j.undo ?? '' } : {}),
  };
}

export const waitingText = (w: { team: string; text: string; mine?: boolean; date?: string }) =>
  `${w.mine ? 'Your team' : TEAM[w.team] ?? w.team}: ${w.text}${w.date ? ` on ${formatDay(w.date)}` : ''}`;

/** After a save: what happened, and who acts next. */
export function stepSaid(step: InstallerStep, o: OrderInstaller): string {
  const j = o.journey;
  if (j?.problem && !j.problem.closed) return `${STEP_FORMS[step].said}. On hold until the problem is closed.`;
  const next = j?.waiting[0];
  return `${STEP_FORMS[step].said}. ${next ? `Next: ${waitingText({ ...next, mine: false })}` : 'Nothing more is waiting.'}`;
}

type Check = NonNullable<InstallerJourney['before']>;
export const checkText = (c: Check) => {
  if (c.skipped) return 'Not checked';
  const wrong = c.answers.filter((a) => !a.ok).map((a) => a.wrong || a.label);
  return `${wrong.length ? `Problem: ${wrong.join(', ')}` : 'Everything good'}${c.late ? ' (written after it had left)' : ''}`;
};

/** One filter, never both: the server applies every one it is sent, and an order past "to find" would vanish. */
export const listFilter = (journey: boolean, status: InstallerSearch, tab: InstallerTab) => (journey ? { tab } : { status });
