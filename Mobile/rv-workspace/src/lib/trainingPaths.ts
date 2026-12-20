/**
 * Set up training (RV web components/training/PathEditor.tsx): the pure edits
 * of a training's lessons and test questions, so the phone keeps the same
 * rules as the web form. Tested in tests/trainingPaths.test.ts. The server
 * (staffTrainingService) checks everything again and names the bad question.
 */
import type { PathItem, PathQuestion, TrainingStage } from '../api/learn';

export const OPTIONS_MIN = 2;
export const OPTIONS_MAX = 6;
export const TITLE_MAX = 100;
export const QUESTION_MAX = 500;
export const OPTION_MAX = 200;

export const blankChoice = (): PathQuestion => ({ type: 'choice', text: '', options: ['', ''], correct: null, lessonId: '' });
export const blankWritten = (): PathQuestion => ({ type: 'written', text: '', options: [], correct: null, lessonId: '' });

export function addLesson(items: PathItem[], lesson: { id: string; title: string } | undefined, stage: TrainingStage): PathItem[] {
  if (!lesson || items.some((i) => i.lessonId === lesson.id)) return items;
  return [...items, { stage, lessonId: lesson.id, title: lesson.title }];
}

/** A question can't keep pointing at a lesson that left the list: saving would be refused. */
export function removeLesson(items: PathItem[], questions: PathQuestion[], lessonId: string): { items: PathItem[]; questions: PathQuestion[] } {
  return {
    items: items.filter((x) => x.lessonId !== lessonId),
    questions: questions.map((q) => (q.lessonId === lessonId ? { ...q, lessonId: '' } : q)),
  };
}

export const setOption = (q: PathQuestion, i: number, v: string): PathQuestion => ({ ...q, options: q.options.map((o, x) => (x === i ? v : o)) });

/** Removing an option keeps the ticked right answer on the same option (or clears it if that one went). */
export function removeOption(q: PathQuestion, i: number): PathQuestion {
  if (q.options.length <= OPTIONS_MIN) return q;
  return {
    ...q,
    options: q.options.filter((_, x) => x !== i),
    correct: q.correct === i ? null : (q.correct !== null && q.correct > i ? q.correct - 1 : q.correct),
  };
}

export const addOption = (q: PathQuestion): PathQuestion => (q.options.length >= OPTIONS_MAX ? q : { ...q, options: [...q.options, ''] });

/** What the phone refuses before sending (the same checks the server makes); '' = fine. */
export function pathProblem(d: { title: string; team: string; questions: PathQuestion[] }, isNew: boolean): string {
  const title = d.title.trim();
  if (!title) return 'Give the training a job title.';
  if (title.length > TITLE_MAX) return `Keep the title under ${TITLE_MAX} characters.`;
  if (isNew && !d.team) return 'Choose a team.';
  for (const [n, q] of d.questions.entries()) {
    const where = `Question ${n + 1}`;
    if (!q.text.trim()) return `${where} needs some text.`;
    if (q.type !== 'choice') continue;
    const opts = q.options.map((o) => o.trim());
    if (opts.length < OPTIONS_MIN || opts.length > OPTIONS_MAX) return `${where} needs ${OPTIONS_MIN} to ${OPTIONS_MAX} options.`;
    if (opts.some((o) => !o)) return `${where} has an empty option.`;
    if (new Set(opts).size !== opts.length) return `${where} has the same option twice.`;
    if (q.correct === null || q.correct < 0 || q.correct >= opts.length) return `${where} needs the right answer marked.`;
  }
  return '';
}
