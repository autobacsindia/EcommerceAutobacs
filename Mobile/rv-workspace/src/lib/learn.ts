/**
 * Small pure rules of the Lessons and Training screens — the same ones RV web
 * applies (components/training/TrainingDetail, PathEditor, lessons/types).
 * The server marks the test; nothing here works out a score.
 * Tested in tests/learn.test.ts.
 */
import { linesToRich, notesForEditing } from './richText';
import type { Attempt, AttemptQuestion, Lesson, LessonFileKind, LessonMeta, LessonPerson, OpenQuestion, PathSummary, TestAnswers, TrainingStage, TrainingStatus } from '../api/learn';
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

// ── Posting and editing a lesson (RV web LessonForm, NewLesson, LessonDetail) ──


export const LESSON_TITLE_MAX = 140;
export const LESSON_TOPIC_MAX = 60;
export const LESSON_NOTES_MAX = 50000;

/** The form's boxes. `notes` is the phone's lines (lib/richText), not HTML. */
export type LessonDraft = { title: string; notes: string; topic: string; audience: string; ownerId: string };
export const EMPTY_LESSON: LessonDraft = { title: '', notes: '', topic: '', audience: '', ownerId: '' };

export function lessonDraftOf(l: Pick<Lesson, 'title' | 'body' | 'topic' | 'audience' | 'owner'>): LessonDraft & { notesEditable: boolean } {
  const n = notesForEditing(l.body);
  return { title: l.title, notes: n.text, topic: l.topic, audience: l.audience, ownerId: l.owner.id, notesEditable: n.editable };
}

/** RV web's two checks before sending ('' = fine). */
export function lessonDraftProblem(d: LessonDraft): string {
  if (!d.title.trim()) return 'Give the lesson a title.';
  if (!d.audience) return 'Choose who the lesson is for.';
  return '';
}

/** "Who can see it": where this person may post, plus the lesson's current home even if they could not post there anew. */
export function lessonAudiences(meta: Pick<LessonMeta, 'postTo' | 'sections'> | undefined, current: string): { value: string; label: string }[] {
  const options = (meta?.postTo ?? []).map((o) => ({ value: o.key, label: o.label }));
  if (!current || options.some((o) => o.value === current)) return options;
  return [{ value: current, label: meta?.sections.find((s) => s.key === current)?.label ?? current }, ...options];
}

/** "Who keeps it up to date": anyone for the whole company, else the admin and that team. */
export const lessonOwners = (people: LessonMeta['people'] | undefined, audience: string) =>
  (people ?? []).filter((p) => audience === 'company' || p.isAdmin || p.team === audience);

/** POST /staff/lessons — RV web's body (ownerId '' = "Me"). */
export function newLessonBody(d: LessonDraft): { title: string; body: string; topic: string; audience: string; ownerId: string } {
  return { title: d.title, body: linesToRich(d.notes), topic: d.topic, audience: d.audience, ownerId: d.ownerId };
}

/**
 * PATCH /staff/lessons/:id — RV web's body with the lesson's `rev`. The notes go
 * ONLY when the phone could edit them and they were changed: notes with
 * formatting the phone cannot keep are never sent, so they stay exactly as saved.
 * Who can see it / the owner go only for someone who may manage the lesson.
 */
export function lessonChanges(
  l: Pick<Lesson, 'rev' | 'body' | 'can'>, d: LessonDraft,
): { rev: number; title: string; topic: string; body?: string; audience?: string; ownerId?: string } {
  const was = notesForEditing(l.body);
  return {
    rev: l.rev, title: d.title, topic: d.topic,
    ...(was.editable && d.notes !== was.text ? { body: linesToRich(d.notes) } : {}),
    ...(l.can.manage ? { audience: d.audience, ...(d.ownerId ? { ownerId: d.ownerId } : {}) } : {}),
  };
}

// ── Lesson files (RV web lessons/types: lessonFileType, lessonFileProblem) ──

const GB = 1024 * 1024 * 1024;
const MB = 1024 * 1024;
const LESSON_TYPES: Record<string, string> = {
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/x-m4v', pdf: 'application/pdf',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', ppt: 'application/vnd.ms-powerpoint',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', doc: 'application/msword',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
};

/** The type to upload as, from the file's extension ('' = not a lesson file). */
export const lessonFileType = (name: string) => LESSON_TYPES[name.split('.').pop()?.toLowerCase() ?? ''] ?? '';

/** Why this file can't be added ('' when it can). The server checks the real bytes after the upload. */
export function lessonFileProblem(file: { name: string; size?: number }): string {
  const type = lessonFileType(file.name);
  if (!type) return `"${file.name}" can't be added. Use a video (MP4, MOV, WebM), PDF or photo.`;
  if (typeof file.size !== 'number' || file.size < 1) return `The phone could not read the size of "${file.name}". Choose it again.`;
  const video = type.startsWith('video/');
  if (file.size > (video ? 2 * GB : 100 * MB)) return `"${file.name}" is over the ${video ? '2 GB' : '100 MB'} limit.`;
  return '';
}
