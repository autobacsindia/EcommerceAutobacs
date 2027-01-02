/** Putting one day's clock-ins right: what is sent (pure — tests/dayEdit.test.ts). The server checks the day still makes sense. */
import type { DayChange, DayPunch, PunchType } from '../api/types';

const ist = (at: string) => {
  const s = new Date(Date.parse(at) + 330 * 60_000).toISOString();
  return { date: s.slice(0, 10), time: s.slice(11, 16) };
};
const toIso = (date: string, time: string) => new Date(`${date}T${time}:00+05:30`).toISOString();

export type DayLine = { key: string; punch?: DayPunch; type: PunchType; time: string; removed?: boolean };

/** Only entries that count; one waiting for a check is decided on the Approve tab. */
export const dayLines = (punches: DayPunch[]): DayLine[] =>
  punches.filter((p) => p.status === 'accepted').map((p) => ({ key: p.id, punch: p, type: p.type, time: ist(p.at).time }));
export const heldCount = (punches: DayPunch[]) => punches.filter((p) => p.status === 'pending_review').length;

/** Only what was changed. An entry after midnight (a late clock-out) stays on its own date. */
export function dayChanges(date: string, lines: DayLine[]): DayChange[] {
  return lines.flatMap((l): DayChange[] => {
    if (!l.punch) return l.removed ? [] : [{ type: l.type, at: toIso(date, l.time) }];
    if (l.removed) return [{ id: l.punch.id, remove: true }];
    const was = ist(l.punch.at);
    return was.time === l.time ? [] : [{ id: l.punch.id, at: toIso(was.date, l.time) }];
  });
}

export function dayProblem(date: string, lines: DayLine[], reason: string): string {
  if (lines.some((l) => !l.removed && !/^\d{2}:\d{2}$/.test(l.time))) return 'Give every entry a time.';
  if (!dayChanges(date, lines).length) return 'Nothing has changed.';
  if (reason.trim().length < 3) return 'Say why. The employee and the history both show it.';
  return '';
}
