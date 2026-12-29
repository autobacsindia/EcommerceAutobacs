/**
 * Approvals helpers (pure — tests/approvals.test.ts). The server decides who
 * may approve and whether a decision stands; these only shape the screen.
 */
import type { AppCapabilities, Decision, LeaveRequest, ReviewReason } from '../api/types';
import { ApiError, errorMessage } from '../api/http';

export type Section = 'leave' | 'fixDay' | 'facePunch';

export const SECTION_LABEL: Record<Section, string> = { leave: 'Leave', fixDay: 'Fix day', facePunch: 'Face check' };

/**
 * Held clock-ins (GET/POST /hr/punches/review…) are HR/admin only on the
 * server — the same people `isHr` names — so the section follows `isHr`.
 */
const canSee = (c: AppCapabilities, s: Section): boolean => (s === 'facePunch' ? c.isHr : c.canApprove[s]);

/** Sections this login may see, in a fixed order. */
export function visibleSections(c: AppCapabilities): Section[] {
  return (['leave', 'fixDay', 'facePunch'] as const).filter((s) => canSee(c, s));
}

const REASON_TEXT: Record<string, string> = {
  face: 'Face did not match',
  offline_late: 'Sent late from offline',
  impossible_jump: 'Location jumped too far',
};

/** Why a clock-in was held, in plain words. Unknown codes are shown as "Needs a look". */
export function reviewReasonText(reasons: ReviewReason[]): string {
  const words = [...new Set(reasons.map((r) => REASON_TEXT[r] ?? 'Needs a look'))];
  return words.length ? words.join(' · ') : 'Needs a look';
}

/** A rejection must say why (the leave API refuses < 3 characters). */
export function decisionError(decision: Decision, note: string): string | null {
  if (decision === 'rejected' && note.trim().length < 3) return 'Write a short reason for the person.';
  return null;
}

export const NO_CAPS: AppCapabilities = {
  canApprove: { leave: false, fixDay: false },
  canSeeToday: false,
  isHr: false,
  isHead: false,
};

export function canApproveAnything(c: AppCapabilities | undefined): boolean {
  return !!c && (c.canApprove.leave || c.canApprove.fixDay || c.isHr);
}

/**
 * The Approvals tab while the server's answer is still coming, and after it.
 * 'waiting': not in the bar yet, but it can be opened — a tap on "asks for work
 * from home" that starts the app must land there, not on Today.
 */
export function approvalsTab(c: AppCapabilities, ready: boolean): 'shown' | 'waiting' | 'closed' {
  if (canApproveAnything(c)) return 'shown';
  return ready ? 'closed' : 'waiting';
}

/**
 * A plain "someone else decided" only for a real race (stale rev / gone). A 409
 * that carries a reason — a team clash sent to management, dates overlapping
 * approved leave, a medical certificate still missing — keeps the server's words, or the approver never learns why.
 */
export const conflictText = (err: unknown) => {
  if (!(err instanceof ApiError)) return errorMessage(err);
  const reasoned = err.code === 'TEAM_CLASH' || /overlap|management|certificate/i.test(err.message);
  if (err.status === 409 && reasoned) return `${err.message} The list is refreshed.`;
  return err.status === 409 || err.status === 404 ? 'Someone else already decided this. The list is refreshed.' : errorMessage(err);
};

/** Where a request stands on its medical certificate. */
export function certificateState(r: Pick<LeaveRequest, 'certificate' | 'documentRequired'>): 'added' | 'missing' | 'none' {
  if (r.certificate) return 'added';
  return r.documentRequired ? 'missing' : 'none';
}

/**
 * The number on the Approve tab: leave plus work from home and on-duty, the same count as
 * the website. Another page behind either list makes it "50+", never a wrong exact number.
 */
export function waitingBadge(lists: { items: unknown[]; nextCursor: string | null }[]): string | undefined {
  const n = lists.reduce((sum, l) => sum + l.items.length, 0);
  if (!n) return undefined;
  return lists.some((l) => l.nextCursor) ? `${n}+` : String(n);
}
