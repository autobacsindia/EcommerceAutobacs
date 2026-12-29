/**
 * Words for a Meta lead: the sheet's details, its state, the sheet's own problems and
 * the team activity table. The same wording as RV web (components/staff/leads/
 * {MetaLeadCard,MetaLeadPanel,MetaLeadsList,MetaLeadActivity}.tsx). Every number is
 * the server's. Tested in tests/metaLead.test.ts.
 */
import type { MetaLead, MetaLeadActivityPerson, MetaLeadDetail, MetaLeadSync } from '../api/types';
import type { Tone } from '../ui';
import { formatWhen, istDate } from './dates';
import { META_FIELDS, readableLabel } from './leadDetails';

/** Answers come like the columns (`automotive_dealer_/_reseller`). Links and e-mails are left alone. */
export function readableValue(raw: string): string {
  if (!raw.includes('_') || /\s|@|:\/\//.test(raw)) return raw;
  return readableLabel(raw);
}

/** "2 h 5 min", "3 days": how long something has been late. */
export function lateBy(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 24 * 60) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m ? `${h} h ${m} min` : `${h} h`;
  }
  const d = Math.floor(minutes / (24 * 60));
  return `${d} day${d === 1 ? '' : 's'}`;
}

/** The sheet's date as the team reads it (India time), or the cell as typed when it could not be read. */
function sheetDate(l: Pick<MetaLead, 'leadDate' | 'dateRaw' | 'dateHasTime'>): string {
  if (!l.leadDate || Number.isNaN(Date.parse(l.leadDate))) return l.dateRaw;
  const [day, time] = formatWhen(l.leadDate, 0).split(', ');
  return `${day} ${istDate(new Date(l.leadDate)).slice(0, 4)}${l.dateHasTime ? `, ${time}` : ''}`;
}

type Line = { label: string; value: string };
const filled = (rows: { label: string; value?: string | null }[]): Line[] => rows.filter((r): r is Line => !!r.value);

/** What the sales team typed in the sheet, kept as history. */
export const fromTheSheet = (l: MetaLeadDetail): Line[] => filled([
  { label: 'Sales person', value: l.salesPerson },
  { label: 'Status', value: l.status },
  { label: 'Follow-up 1', value: l.followUp1 },
  { label: 'Follow-up 2', value: l.followUp2 },
]);

/** Everything the sheet holds for one lead, to read. */
export const sheetDetails = (l: MetaLeadDetail): Line[] => filled([
  { label: 'Date', value: sheetDate(l) },
  ...META_FIELDS.map((f) => ({ label: f.label, value: l[f.key] })),
  ...(l.extras ?? []).map((x) => ({ label: readableLabel(x.label), value: readableValue(x.value) })),
]);

/** "Also enquired on Lights (Anu following up) · Also in Website leads" */
export const alsoLine = (l: MetaLead): string => [
  ...(l.others ?? []).map((o) => `Also enquired on ${o.tab}${o.followingUp ? ` (${o.followingUp} following up)` : ''}`),
  ...(l.inWebsiteLeads ? ['Also in Website leads'] : []),
].join(' · ');

/** Where the row is in the Google Sheet, when that needs saying. */
export function sheetState(l: MetaLead): string {
  if (l.removedFromSheet) return 'No longer in the sheet';
  return l.sheet?.problem ? 'Not found in the sheet' : '';
}

export const movedLine = (n: number | undefined): string => (n ? `Moved ${n} time${n === 1 ? '' : 's'}` : '');

/** Why it is late: only the reason given for the deadline it has now. */
export const lateBecause = (l: MetaLead): string =>
  (l.lateReason && l.nextFollowUp && l.lateReason.forDeadline === l.nextFollowUp.at ? l.lateReason.text : '');

/** An explanation is asked of someone else who holds the lead, one question at a time. */
export const mayAsk = (l: MetaLead, canReview: boolean): boolean =>
  canReview && !l.resolved && !!l.followingUp && !l.followingUp.mine && !l.explanation?.open;

// ── the sheet's own problems ──

export type SyncNote = { tone: Extract<Tone, 'bad' | 'warn' | 'info' | 'grey'>; text: string };
const s = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function syncNotes(sync: MetaLeadSync | undefined): SyncNote[] {
  if (!sync) return [];
  const out: SyncNote[] = [];
  const wb = sync.writeBack;
  if (wb?.error) {
    const waiting = wb.pending > 0 ? ` ${s(wb.pending, 'change is', 'changes are')} waiting and will be written automatically once this is fixed.` : '';
    const share = wb.robotEmail ? ` In Google Sheets, tap Share and give ${wb.robotEmail} Editor access.` : '';
    out.push({ tone: 'bad', text: `${wb.error}${waiting}${share}` });
  } else if (wb && wb.notInSheet > 0) {
    out.push({ tone: 'warn', text: `${s(wb.notInSheet, 'lead was', 'leads were')} not found in the sheet, so their changes stay here only. They are marked "Not found in the sheet".` });
  }
  if (!sync.connected) out.push({ tone: 'info', text: 'The sales lead sheet is not connected yet.' });
  else if (sync.stale) out.push({ tone: 'warn', text: `Could not update from the sheet since ${formatWhen(sync.lastSuccessAt)}. New leads may be missing here. Check the sheet until this clears.` });
  if (sync.skippedTabs.length) out.push({ tone: 'warn', text: `Could not read these sheet tabs, so their rows are not here: ${sync.skippedTabs.join(', ')}. Check their column headings.` });
  if (sync.columnsMoved.length) out.push({ tone: 'warn', text: `A column was inserted or moved on: ${sync.columnsMoved.join(', ')}. Sales person and Follow-up text from the sheet may be in the wrong place. Your follow-ups here are safe.` });
  if (sync.connected && !sync.stale) {
    const back = !wb || wb.error ? '' : wb.pending > 0 ? ` · ${s(wb.pending, 'change', 'changes')} on the way to the sheet` : wb.lastSuccessAt ? ` · Written to the sheet ${formatWhen(wb.lastSuccessAt)}` : '';
    out.push({ tone: 'grey', text: `Updated from the sheet ${formatWhen(sync.lastSuccessAt)}${back}` });
  }
  return out;
}

// ── team activity ──

export const ACTIVITY_DAYS = [{ value: '1', label: 'Today' }, { value: '7', label: '7 days' }, { value: '30', label: '30 days' }] as const;

/** One person's numbers, in RV web's column order. `bad`: needs attention. */
export function activityCells(p: MetaLeadActivityPerson): { label: string; value: string; bad: boolean }[] {
  const n = (label: string, v: number | null, bad = false, show: (v: number) => string = String) => ({ label, value: v == null ? '—' : show(v), bad: bad && (v ?? 0) > 0 });
  return [
    n('Holding', p.holding), n('Overdue now', p.overdue, true), n('Due today', p.dueToday),
    n('Taken', p.taken), n('Follow-ups', p.followUps), n('On time', p.onTimeRate, false, (v) => `${v}%`),
    n('Moved', p.rescheduled), n('First follow-up', p.avgMinutesToFirst, false, lateBy), n('Questions open', p.openExplanations, true),
  ];
}
