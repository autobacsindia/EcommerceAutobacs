/**
 * On-duty form checks done on the phone — only the obvious mistakes. The
 * SERVER decides the rest (how far back/ahead, overlaps with leave or another
 * on-duty, which days are weekly offs or holidays) and counts the days.
 */
import type { OnDutyInput, OnDutySession } from '../api/types';
import { isRealDate } from './dates';

export type OnDutyDraft = {
  from: string;
  to: string;
  session: OnDutySession;
  place: string;
  reason: string;
};

export type OnDutyErrors = Partial<Record<'from' | 'to' | 'session' | 'place' | 'reason', string>>;

export type OnDutyCheck = { ok: true; input: Omit<OnDutyInput, 'clientRequestId'> } | { ok: false; errors: OnDutyErrors };

export const OD_REASON_MIN = 3;
export const OD_REASON_MAX = 500;
export const OD_PLACE_MAX = 200;

export const SESSION_TEXT: Record<OnDutySession, string> = {
  full: 'Full day',
  first_half: 'First half',
  second_half: 'Second half',
};

export function validateOnDuty(d: OnDutyDraft): OnDutyCheck {
  const errors: OnDutyErrors = {};
  const reason = d.reason.trim();
  const place = d.place.trim();
  if (!isRealDate(d.from)) errors.from = 'Pick the first day.';
  if (!isRealDate(d.to)) errors.to = 'Pick the last day.';
  if (!errors.from && !errors.to && d.to < d.from) errors.to = 'The last day must be on or after the first day.';
  if (d.session !== 'full' && d.from !== d.to) errors.session = 'A half day is for one date only. Make the first and last day the same.';
  if (reason.length < OD_REASON_MIN) errors.reason = 'Say what the work is, e.g. "Installation for a customer".';
  else if (reason.length > OD_REASON_MAX) errors.reason = `Keep it under ${OD_REASON_MAX} letters.`;
  if (place.length > OD_PLACE_MAX) errors.place = `Keep the place under ${OD_PLACE_MAX} letters.`;
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    input: { from: d.from, to: d.to, session: d.session, reason, ...(place ? { place } : {}) },
  };
}

/** "4 Dec", "4 Dec – 6 Dec", "4 Dec (first half)". */
export function onDutyWhen(r: { from: string; to: string; session: OnDutySession }, formatDay: (d: string) => string): string {
  const dates = r.to !== r.from ? `${formatDay(r.from)} – ${formatDay(r.to)}` : formatDay(r.from);
  return r.session === 'full' ? dates : `${dates} (${SESSION_TEXT[r.session].toLowerCase()})`;
}
