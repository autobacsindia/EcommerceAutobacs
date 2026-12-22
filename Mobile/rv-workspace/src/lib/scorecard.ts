/**
 * What a weekly score card shows, line by line. Pure: tests/scorecard.test.ts.
 * The numbers are the server's; the words match RV web's RoleScorecard.
 */
import type { ScoreCard, ScorecardPage } from '../api/scorecard';
import { formatDay } from './dates';
import { rupees } from './format';

export type ScoreLine = { label: string; value: string; hint?: string; bad?: boolean };

/** Office minutes as people say them: "45 min", "2 h 5 min", "—" when there were none. */
export function minutesText(min: number | null): string {
  if (min == null) return '—';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const rest = min % 60;
  return rest ? `${h} h ${rest} min` : `${h} h`;
}

/** "14 Dec" from 'YYYY-MM-DD'. */
export const dayText = (day: string) => formatDay(day).replace(/^\S+ /, '');

export const weekText = (w: ScorecardPage['week']) => `${dayText(w.start)} – ${dayText(w.end)}`;

export function scoreLines(p: ScoreCard, current: boolean): ScoreLine[] {
  const out: ScoreLine[] = [];
  if (p.leads) {
    if (p.leads.taken != null) out.push({ label: 'Leads taken', value: String(p.leads.taken) });
    out.push({ label: 'Leads followed up', value: String(p.leads.followedUp) });
    out.push({
      label: 'First reply to a Meta lead', value: minutesText(p.leads.firstReplyOfficeMinutes),
      hint: p.leads.firstReplies ? `Middle of ${p.leads.firstReplies}, office time` : 'None this week',
    });
  }
  if (p.whatsapp) {
    out.push({
      label: 'WhatsApp reply time', value: minutesText(p.whatsapp.avgOfficeMinutes),
      hint: p.whatsapp.replies ? `Average of ${p.whatsapp.replies} ${p.whatsapp.replies === 1 ? 'reply' : 'replies'}, office time` : 'No replies this week',
    });
  }
  if (p.quotes) {
    out.push({ label: 'Quotes made', value: String(p.quotes.made), hint: `${p.quotes.fromLeads} from leads · ${rupees(p.quotes.madeValue)}` });
    out.push({ label: 'Quotes won', value: String(p.quotes.won), hint: rupees(p.quotes.wonValue) });
  }
  if (p.orders) out.push({ label: 'Paid orders', value: String(p.orders.paid), hint: rupees(p.orders.value) });
  out.push({
    label: 'Hot soup gone late', value: String(p.hotSoup.late), bad: p.hotSoup.late > 0,
    hint: `${p.hotSoup.inTime} close call${p.hotSoup.inTime === 1 ? '' : 's'} finished in time`,
  });
  out.push({ label: 'Tasks done', value: String(p.tasks.done) });
  if (current && p.tasks.overdue != null) out.push({ label: 'Tasks overdue now', value: String(p.tasks.overdue), bad: p.tasks.overdue > 0 });
  return out;
}

/** People under their team, A to Z inside each; teams keep the server's order. */
export function byTeam(people: ScoreCard[]): { label: string; people: ScoreCard[] }[] {
  const m = new Map<string, ScoreCard[]>();
  for (const p of people) m.set(p.teamLabel, [...(m.get(p.teamLabel) ?? []), p]);
  return [...m].map(([label, list]) => ({ label, people: list.sort((a, b) => a.name.localeCompare(b.name)) }));
}
