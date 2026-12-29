/** Careers for HR: words, checks and what a send turned into (pure — tests/staffCareers.test.ts). */
import type { ApplicantReply, ApplicantStatus, ReplyResult, RoleStatus } from '../api/careers';
import { ApiError } from '../api/http';

type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'grey';
export const APPLICANT_STATUSES: { value: ApplicantStatus; label: string; tone: Tone }[] = [
  { value: 'new', label: 'New', tone: 'info' },
  { value: 'reviewing', label: 'Reviewing', tone: 'warn' },
  { value: 'shortlisted', label: 'Shortlisted', tone: 'info' },
  { value: 'rejected', label: 'Rejected', tone: 'grey' },
  { value: 'hired', label: 'Hired', tone: 'ok' },
];
export const applicantStatus = (s: ApplicantStatus) => APPLICANT_STATUSES.find((x) => x.value === s) ?? { value: s, label: s, tone: 'grey' as Tone };
export const ROLE_STATUSES: { value: RoleStatus; label: string; tone: Tone }[] = [
  { value: 'open', label: 'Open', tone: 'ok' }, { value: 'draft', label: 'Draft', tone: 'warn' }, { value: 'closed', label: 'Closed', tone: 'grey' }, { value: 'filled', label: 'Filled', tone: 'info' },
];
export const roleStatus = (s: RoleStatus) => ROLE_STATUSES.find((x) => x.value === s) ?? { value: s, label: s, tone: 'grey' as Tone };

export const statusQuestion = (name: string, next: ApplicantStatus) => (next === 'rejected'
  ? 'The candidate will be emailed the rejection notice (sent once). Continue?'
  : `Change ${name}’s status to ${applicantStatus(next).label}?`);

export const SUBJECT_MAX = 200;
export const MESSAGE_MAX = 5000;
export const NOTES_MAX = 5000;
/** The same subject the website starts with. */
export const defaultSubject = (role: string) => `Your application for ${role} — Autobacs India`;

/** Notes formatted on the website (lists, bold): plain typing here would flatten them, so they are only shown. */
export const isFormatted = (notes: string | undefined) => /^\s*<(p|h[1-6]|ul|ol|blockquote|pre)(\s[^>]*)?>/i.test(notes ?? '');
export const plainNotes = (notes: string) =>
  notes.replace(/<li[^>]*>/gi, '• ').replace(/<br\s*\/?>|<\/(p|li|h[1-6]|blockquote|pre)>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/\n{2,}/g, '\n').trim();

/** `spent`: the server settled this draft, so the next send is a new one. Otherwise the same key is used again and cannot mail twice. */
export type SendOutcome = { ok: boolean; spent: boolean; text: string; replies?: ApplicantReply[] };
export function replyOutcome(res: ReplyResult, to: string): SendOutcome {
  if (res.reply?.status === 'sent') return { ok: true, spent: true, text: `Sent to ${to}.`, replies: res.replies };
  if (res.reply?.status === 'sending') return { ok: false, spent: false, text: 'This reply is already being sent. Check the list below in a moment.', replies: res.replies };
  return { ok: false, spent: res.reply?.status === 'failed', text: res.message || 'The email could not be sent.', replies: res.replies };
}
export function replyFailure(err: unknown): SendOutcome {
  const e = err instanceof ApiError ? err : null;
  const settled = e?.extra as ReplyResult | undefined;
  const why = e?.message || 'Could not reach the server.';
  if (settled?.outcome === 'failed' || settled?.reply?.status === 'failed') return { ok: false, spent: true, text: `Not sent. ${why}`, replies: settled.replies };
  if (e && e.status >= 400 && e.status < 500) return { ok: false, spent: false, text: `Not sent. ${why}` };
  return { ok: false, spent: false, text: 'We could not confirm whether it was sent. Tapping Send again is safe: it will not send twice.' };
}
