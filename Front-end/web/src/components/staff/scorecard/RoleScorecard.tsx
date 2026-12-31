'use client';

import { useState } from 'react';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import { hoursText, useOfficeHours } from '@/hooks/queries/useOfficeHours';
import { errorMessage, rupees } from '@/components/staff/sales/types';

/** One person's week, exactly as GET /staff/scorecard serves it (services/roleScorecardService.js). */
export type ScoreCard = {
  userId: string;
  name: string;
  team: string;
  teamLabel: string;
  role: string;
  kind: 'seller' | 'support' | 'team';
  joinedOn: string | null;
  hotSoup: { late: number; inTime: number };
  tasks: { done: number; overdue: number | null };
  leads: { taken: number | null; followedUp: number; firstReplies: number; firstReplyOfficeMinutes: number | null } | null;
  whatsapp: { replies: number; avgOfficeMinutes: number | null } | null;
  quotes: { made: number; fromLeads: number; madeValue: number; won: number; wonValue: number } | null;
  orders: { paid: number; value: number } | null;
};
export type ScorecardPage = {
  scope: 'self' | 'team' | 'all';
  team: string | null;
  week: { start: string; end: string; current: boolean; previous: string | null; next: string | null };
  people: ScoreCard[];
  nextCursor: string | null;
};

const TEAMS: { key: string; label: string }[] = [
  { key: '', label: 'All teams' },
  { key: 'sales', label: 'GTM' },
  { key: 'procurement', label: 'Procurement' },
  { key: 'accounts', label: 'Accounts' },
  { key: 'operations', label: 'Operations' },
  { key: 'marketing', label: 'Marketing' },
  { key: 'developer', label: 'Developer' },
  { key: 'hr', label: 'HR' },
];

/** "14 Dec" from 'YYYY-MM-DD' (a calendar day: no time zone to convert). */
export function dayText(day: string) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}
/** Office minutes as people say them: "45 min", "2 h 5 min", "—" when there were none. */
export function minutesText(min: number | null) {
  if (min == null) return '—';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const rest = min % 60;
  return rest ? `${h} h ${rest} min` : `${h} h`;
}

function Stat({ label, value, hint, warn = false }: { label: string; value: React.ReactNode; hint?: string; warn?: boolean }) {
  return (
    <div className="rounded-lg bg-gray-50 px-3 py-2">
      <dt className="text-xs text-gray-500">{label}</dt>
      <dd className={`text-lg font-semibold ${warn ? 'text-red-700' : 'text-gray-900'}`}>{value}</dd>
      {hint && <dd className="text-xs text-gray-500">{hint}</dd>}
    </div>
  );
}

function Card({ p, current }: { p: ScoreCard; current: boolean }) {
  return (
    <article aria-label={p.name} className="rounded-xl border border-gray-200 bg-white p-4">
      <header className="mb-3 flex flex-wrap items-baseline gap-x-2">
        <h3 className="font-semibold text-gray-900">{p.name}</h3>
        <span className="text-xs text-gray-500">{p.role} · {p.teamLabel}</span>
        {p.joinedOn && (
          <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs text-blue-700">New — joined {dayText(p.joinedOn)}</span>
        )}
      </header>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {p.leads && p.leads.taken != null && <Stat label="Leads taken" value={p.leads.taken} />}
        {p.leads && <Stat label="Leads followed up" value={p.leads.followedUp} />}
        {p.leads && (
          <Stat label="First reply to a Meta lead" value={minutesText(p.leads.firstReplyOfficeMinutes)}
            hint={p.leads.firstReplies ? `middle of ${p.leads.firstReplies}, office time` : 'none this week'} />
        )}
        {p.whatsapp && (
          <Stat label="WhatsApp reply time" value={minutesText(p.whatsapp.avgOfficeMinutes)}
            hint={p.whatsapp.replies ? `average of ${p.whatsapp.replies} replies, office time` : 'no replies this week'} />
        )}
        {p.quotes && (
          <Stat label="Quotes made" value={p.quotes.made}
            hint={`${p.quotes.fromLeads} from leads · ${rupees(p.quotes.madeValue)}`} />
        )}
        {p.quotes && <Stat label="Quotes won" value={p.quotes.won} hint={rupees(p.quotes.wonValue)} />}
        {p.orders && <Stat label="Paid orders" value={p.orders.paid} hint={rupees(p.orders.value)} />}
        <Stat label="Hot soup gone late" value={p.hotSoup.late} warn={p.hotSoup.late > 0}
          hint={`${p.hotSoup.inTime} close call${p.hotSoup.inTime === 1 ? '' : 's'} finished in time`} />
        <Stat label="Tasks done" value={p.tasks.done} />
        {current && p.tasks.overdue != null && <Stat label="Tasks overdue now" value={p.tasks.overdue} warn={p.tasks.overdue > 0} />}
      </dl>
    </article>
  );
}

/**
 * The weekly role scorecard. A member sees their own card, a team head their
 * team, the admin every team (with a team picker). Read-only: the server counts
 * from what the panel already records; this only lays it out.
 */
export default function RoleScorecard({ admin = false }: { admin?: boolean }) {
  const [week, setWeek] = useState('');
  const [team, setTeam] = useState('');
  const q = useInfiniteQuery({
    queryKey: staffKeys.scorecard(week, team),
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams();
      if (week) params.set('week', week);
      if (team) params.set('team', team);
      if (pageParam) params.set('cursor', pageParam);
      const qs = params.toString();
      return apiClient.get<ScorecardPage>(`/staff/scorecard${qs ? `?${qs}` : ''}`);
    },
    initialPageParam: '' as string,
    getNextPageParam: (last) => last.nextCursor || undefined,
    placeholderData: keepPreviousData,
  });

  const first = q.data?.pages[0];
  const lines = useOfficeHours();
  // The hours at the end of the week on screen, so an old week shows the hours it was counted in.
  const hours = first ? hoursText(lines, first.week.end) : '';
  const people = q.data?.pages.flatMap((p) => p.people) ?? [];
  const byTeam = new Map<string, ScoreCard[]>();
  people.forEach((p) => byTeam.set(p.teamLabel, [...(byTeam.get(p.teamLabel) ?? []), p]));
  const groups = [...byTeam.entries()].map(([label, list]) => [label, [...list].sort((a, b) => a.name.localeCompare(b.name))] as const);

  return (
    <div className="max-w-6xl space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Weekly scorecard</h1>
        <p className="text-sm text-gray-500">
          {first?.scope === 'self' ? 'Your week' : first?.scope === 'team' ? "Your team's week" : "Every team's week"}, Monday to Sunday, from what the panel already records.
          Times count office hours only (Mon–Sat{hours && `, ${hours}`}).
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1" role="group" aria-label="Week">
          <button type="button" aria-label="Previous week" disabled={!first?.week.previous}
            onClick={() => first?.week.previous && setWeek(first.week.previous)}
            className="rounded border border-gray-300 p-1.5 disabled:opacity-40"><ChevronLeft className="h-4 w-4" aria-hidden /></button>
          <span className="min-w-44 text-center text-sm font-medium text-gray-800">
            {first ? `${dayText(first.week.start)} – ${dayText(first.week.end)}${first.week.current ? ' (this week so far)' : ''}` : '…'}
          </span>
          <button type="button" aria-label="Next week" disabled={!first?.week.next}
            onClick={() => first?.week.next && setWeek(first.week.next)}
            className="rounded border border-gray-300 p-1.5 disabled:opacity-40"><ChevronRight className="h-4 w-4" aria-hidden /></button>
        </div>
        {admin && (
          <label className="flex items-center gap-2 text-sm text-gray-700">Team
            <select value={team} onChange={(e) => setTeam(e.target.value)} className="rounded border border-gray-300 px-2 py-1">
              {TEAMS.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
            </select>
          </label>
        )}
      </div>

      {q.isError && <p role="alert" className="text-sm text-red-700">{errorMessage(q.error, 'Could not load the scorecard.')}</p>}
      {q.isPending && <p className="text-sm text-gray-500">Loading…</p>}
      {first && people.length === 0 && <p className="text-sm text-gray-500">Nobody to show for this week.</p>}

      {groups.map(([label, list]) => (
        <section key={label} aria-label={label} className="space-y-3">
          {first?.scope !== 'self' && <h2 className="text-base font-semibold text-gray-800">{label}</h2>}
          {list.map((p) => <Card key={p.userId} p={p} current={!!first?.week.current} />)}
        </section>
      ))}

      {q.hasNextPage && (
        <button type="button" onClick={() => q.fetchNextPage()} disabled={q.isFetchingNextPage}
          className="rounded border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50">
          {q.isFetchingNextPage ? 'Loading…' : 'Show more'}
        </button>
      )}

      <details className="text-xs text-gray-600">
        <summary className="cursor-pointer">How each number is counted</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li><b>Leads taken</b>: website and Meta leads that became yours this week and are still yours.</li>
          <li><b>Leads followed up</b>: different leads you recorded a follow-up on this week.</li>
          <li><b>First reply to a Meta lead</b>: office time from taking a Meta lead to its first follow-up (the middle value, so one slow day does not hide the rest).</li>
          <li><b>WhatsApp reply time</b>: office time a customer waited for your reply from the panel (the same number as the Sales team report).</li>
          <li><b>Quotes made / won</b>: quotations made this week (and how many from a lead); quotations that turned into an order this week, whenever they were made.</li>
          <li><b>Paid orders</b>: orders credited to you, made this week and paid.</li>
          <li><b>Hot soup gone late</b>: items that went past their time while you held them. <b>Close calls</b>: items that got near their limit and were still finished in time.</li>
          <li><b>Tasks</b>: tasks you finished this week, and tasks past their deadline right now. Personal tasks are never counted.</li>
          <li>People who have left are not listed here; their history is under Past members.</li>
        </ul>
      </details>
    </div>
  );
}
