/**
 * Small pure rules of the Lessons and Training screens — the same ones RV web
 * applies (components/training/TrainingDetail, PathEditor, lessons/types).
 * The server marks the test; nothing here works out a score.
 * Tested in tests/learn.test.ts.
 */
import type { Attempt, AttemptQuestion, LessonFileKind, LessonPerson, OpenQuestion, PathSummary, TestAnswers, TrainingStage, TrainingStatus } from '../api/learn';
import type { Tone } from '../ui';

export const TRAINING_STAGES: { key: TrainingStage; label: string }[] = [
  { key: 'day1', label: 'Day 1' }, { key: 'week1', label: 'Week 1' }, { key: 'month1', label: 'Month 1' },
];

export const TRAINING_STATUS: Record<TrainingStatus, { label: string; tone: Tone }> = {
  learning: { label: 'Learning', tone: 'info' },
  marking: { label: 'Waiting for marking', tone: 'warn' },
  ready_for_signoff: { label: 'Passed: ready for sign-off', tone: 'warn' },
  needs_help: { label: 'Out of attempts', tone: 'bad' },
  signed_off: { label: 'Trained and signed off', tone: 'ok' },
  cancelled: { label: 'Cancelled', tone: 'grey' },
};
export const trainingStatus = (s: string) => TRAINING_STATUS[s as TrainingStatus] ?? { label: s, tone: 'grey' as Tone };

export const TRAINING_EMPTY: Record<string, string> = {
  mine: 'You have no training yet. Your team head assigns it.',
  buddy: 'You are not anyone’s buddy right now.',
  team: 'Nobody in the team is on training. Assign one to start.',
};

/** Questions left blank: a written one with no words, a choice with nothing picked. They count as wrong. */
export function blankCount(questions: OpenQuestion[], answers: TestAnswers): number {
  return questions.filter((q) => (q.type === 'written' ? !String(answers[q.id] ?? '').trim() : answers[q.id] === undefined)).length;
}

/** The question asked before handing in (the web's confirm). */
export function handInQuestion(questions: OpenQuestion[], answers: TestAnswers, attemptNumber: number): string {
  const blank = blankCount(questions, answers);
  return `${blank ? `${blank} left blank will count as wrong. ` : ''}Hand in your test? This uses attempt ${attemptNumber}.`;
}

/** The written answers a head still has to mark (the server marks the choices). */
export const toMarkQuestions = (attempt: Attempt): AttemptQuestion[] => (attempt.questions ?? []).filter((q) => q.right === null);
export const marksComplete = (attempt: Attempt, marks: Record<string, boolean>): boolean =>
  toMarkQuestions(attempt).every((q) => typeof marks[q.id] === 'boolean');

/** "Attempt 2: 80% (passed)" — the score is the server's. */
export function attemptLine(t: Attempt, passMark: number): string {
  return `Attempt ${t.number}: ${t.status === 'marking' ? 'waiting for marking' : `${t.score}% (${t.passed ? 'passed' : `needs ${passMark}%`})`}`;
}

/** Attempts left, or null when the server did not say. */
export function attemptsLeft(a: { attemptsAllowed?: number; attemptsUsed?: number }): number | null {
  return a.attemptsAllowed !== undefined && a.attemptsUsed !== undefined ? a.attemptsAllowed - a.attemptsUsed : null;
}

/** A training can be assigned once it has a lesson and a question (PathEditor AssignBox). */
export const pathReady = (p: Pick<PathSummary, 'lessonCount' | 'questionCount'>) => p.lessonCount > 0 && p.questionCount > 0;
/** Who can be put on this training: people of its team. Their buddy: anyone else. */
export const learnersFor = (people: LessonPerson[], team: string) => people.filter((p) => p.team === team);
export const buddiesFor = (people: LessonPerson[], userId: string) => people.filter((p) => p.id !== userId);

export const LESSON_KIND_LABEL: Record<LessonFileKind, string> = { video: 'Video', pdf: 'PDF', slides: 'PowerPoint', document: 'Document', image: 'Photo' };
/** What the file's button says: a video plays, a PDF or photo opens, the rest download. */
export const lessonFileVerb = (kind: LessonFileKind) => (kind === 'video' ? 'Play' : kind === 'pdf' || kind === 'image' ? 'Open' : 'Download');

export function formatSize(bytes: number): string {
  const GB = 1024 * 1024 * 1024;
  const MB = 1024 * 1024;
  if (bytes >= GB) return `${(bytes / GB).toFixed(1)} GB`;
  if (bytes >= MB) return `${Math.round(bytes / MB)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
