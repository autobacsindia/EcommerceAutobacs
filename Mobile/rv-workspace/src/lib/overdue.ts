/**
 * Why a parcel is past its expected delivery date: the same reasons and limits as
 * RV web and the server (Back-end utils/parcelEta.js). Tested in tests/overdue.test.ts.
 */
import type { Frame } from '../api/types';

export type OverdueCode = 'supplier_delay' | 'courier_delay' | 'customer_unreachable' | 'address_issue' | 'other';
export const OVERDUE_REASONS: { value: OverdueCode; label: string }[] = [
  { value: 'supplier_delay', label: 'Supplier delay' },
  { value: 'courier_delay', label: 'Courier delay' },
  { value: 'customer_unreachable', label: 'Customer unreachable' },
  { value: 'address_issue', label: 'Address issue' },
  { value: 'other', label: 'Other' },
];
export const MAX_OVERDUE_NOTE = 300;

export type OverdueDraft = { code: OverdueCode | ''; note: string; file: Frame | null };
/** `expectedDate` is the date on screen: the server refuses if it was changed since. */
export type OverdueInput = { code: OverdueCode; note: string; expectedDate: string | null; requestId: string; file?: Frame | null };

/** What stops the save, in plain words; '' when it can go. */
export function overdueProblem(d: OverdueDraft): string {
  if (!d.code) return 'Choose a reason.';
  if (d.code === 'other' && !d.note.trim()) return 'Say what happened.';
  return '';
}

export const overdueBody = (i: OverdueInput) => ({ code: i.code, note: i.note.trim(), expectedDate: i.expectedDate, requestId: i.requestId });
/** The same, as multipart fields: a date that is not known is left out. */
export const overdueFields = (i: OverdueInput): [string, string][] => [
  ['code', i.code], ['note', i.note.trim()], ...(i.expectedDate ? [['expectedDate', i.expectedDate] as [string, string]] : []), ['requestId', i.requestId],
];
