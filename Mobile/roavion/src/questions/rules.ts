/**
 * Product questions, display and form side. The server holds every new question
 * until our team answers it, so only answered ones ever come back.
 *
 * Pure functions, no React, so they are unit-tested.
 */
export const QUESTION_MIN = 10;
export const QUESTION_MAX = 500;
/** Asked for per request; the server caps the page itself. */
export const QUESTIONS_PAGE_SIZE = 5;

export interface ProductQuestion {
  id: string;
  question: string;
  answer: string;
  askedBy: string;
  createdAt: string;
}

const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** One row from the server; null when it cannot be shown (one odd row must not break the page). */
export function toQuestion(raw: unknown): ProductQuestion | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const [id, question, answer] = [text(r._id), text(r.question), text(r.answer)];
  if (!id || !question || !answer) return null;
  return { id, question, answer, askedBy: text(r.userName) || 'Customer', createdAt: text(r.createdAt) };
}

/** What stops this question being sent, or '' when it can go. */
export function questionProblem(input: string): string {
  const n = input.trim().length;
  if (n < QUESTION_MIN) return `Please write at least ${QUESTION_MIN} characters.`;
  if (n > QUESTION_MAX) return `Please keep it under ${QUESTION_MAX} characters.`;
  return '';
}
