/**
 * Team leave clash wording. The SERVER decides whether there is a clash (at
 * the preview, again at submit, and again at every approval); the phone only
 * turns its answer into a sentence like
 *   "Ravi from Procurement is on leave on Fri 5 Dec — this needs management approval."
 */
import type { TeamClashPreview } from '../api/types';
import { formatDay } from './dates';

const MAX_DAYS = 3;
const MAX_PEOPLE = 3;

const daysText = (dates: string[]) =>
  dates.slice(0, MAX_DAYS).map(formatDay).join(', ') + (dates.length > MAX_DAYS ? ` and ${dates.length - MAX_DAYS} more` : '');

/** One line per teammate who is off on one of my days. Empty when there is no clash. */
export function clashLines(p: Pick<TeamClashPreview, 'teamName' | 'clashes'> | null | undefined): string[] {
  if (!p?.clashes?.length) return [];
  const from = p.teamName ? ` from ${p.teamName}` : '';
  const lines = p.clashes.slice(0, MAX_PEOPLE).map((c) => {
    const waiting = c.status === 'approved' ? 'is on leave' : 'has asked for leave';
    return `${c.name}${from} ${waiting} on ${daysText(c.dates)}.`;
  });
  if (p.clashes.length > MAX_PEOPLE) lines.push(`${p.clashes.length - MAX_PEOPLE} more from your team ${p.clashes.length - MAX_PEOPLE === 1 ? 'is' : 'are'} also off.`);
  return lines;
}

export const MANAGEMENT_NOTE = 'Someone from your team is already off on these days, so this needs management approval. You can still send it.';
