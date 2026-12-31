/** Words on the delays and hot soup screens, as RV web says them. Tested in tests/delaysSoup.test.ts. */
import type { DelayItem } from '../api/teams';
import type { SoupItem } from '../api/soup';
import { formatClock, formatDay, formatWhen } from './dates';

export const STAFF_TEAMS: Record<string, string> = {
  procurement: 'Procurement', operations: 'Operations', sales: 'GTM', accounts: 'Accounts', marketing: 'Marketing', developer: 'Developer', hr: 'HR',
};

const OFFICE_DAY = 8 * 60; // 8 hours, before and after the 2027-01-01 change
/** Office minutes: "45m", "3h 20m", "2 days 1h" (an office day is 8 hours). */
export function officeTime(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const d = Math.floor(m / OFFICE_DAY);
  const h = Math.floor((m % OFFICE_DAY) / 60);
  if (d) return `${d} day${d === 1 ? '' : 's'}${h ? ` ${h}h` : ''}`;
  return h ? `${h}h${m % 60 ? ` ${m % 60}m` : ''}` : `${m}m`;
}

/** The summary time comes as minutes after midnight (1050). An older demo or server may send '17:30'. */
export function summaryTime(at: number | string): string {
  return formatClock(typeof at === 'number' ? `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}` : at);
}

export function delayWhen(d: Pick<DelayItem, 'bucket' | 'dueAt' | 'minutesLate'>): string {
  if (d.bucket === 'late') return d.minutesLate ? `${officeTime(d.minutesLate)} late (office time)` : 'Late';
  return d.dueAt ? `Due ${formatWhen(d.dueAt)}` : '';
}
/** A parcel past its date may be explained from the list until a follow-up is planned (RV web's rule). */
export const canExplainHere = (d: DelayItem) => d.kind === 'parcel' && !!d.etaDay && !d.nextFollowUp && !!d.order?.id && !!d.shipmentId;
export function delayFacts(d: DelayItem): string[] {
  return [
    d.reason?.control ? (d.reason.control === 'outside' ? 'Outside our control' : 'Inside our control') : '',
    d.flags?.noEta ? 'No expected delivery date' : '',
    d.nextFollowUp ? `Next follow-up ${formatDay(d.nextFollowUp)}` : '',
  ].filter(Boolean);
}

export const heldLine = (i: Pick<SoupItem, 'heldMin' | 'pct' | 'late' | 'dueAt'>) =>
  `Held ${officeTime(i.heldMin)} · ${i.pct}% of its time · ${i.late ? 'was due' : 'due'} ${formatWhen(i.dueAt)}`;

/** Who holds a board item: a person, a team, "Admin to act", or "Unassigned". */
export function soupHolder(o: NonNullable<SoupItem['owner']>): string {
  if (o.source === 'admin_to_act') return 'Admin to act';
  if (o.source === 'team') return o.name || `${STAFF_TEAMS[o.team] ?? o.team} team`;
  if (!o.id || o.source === 'admins' || o.source === 'unassigned') return 'Unassigned';
  return o.name || 'Unassigned';
}
/** Only a real person can be sent as the board's person filter. */
export const isPerson = (holderId: string) => /^[a-f0-9]{24}$/i.test(holderId);
/** Nobody at all holds it: not a person, a whole team, or "Admin to act" (hotSoup/board.js isUnassigned). */
export const nobodyHolds = (i: Pick<SoupItem, 'owner'>) => !!i.owner && !i.owner.id && !['team', 'admin_to_act'].includes(i.owner.source);
export const assignQuestion = (i: Pick<SoupItem, 'ref' | 'title' | 'stageLabel'>, name: string) =>
  `Give ${i.ref || i.title || 'this item'} (${i.stageLabel}) to ${name}? It moves to their hot soup and they are the one asked about it.`;
