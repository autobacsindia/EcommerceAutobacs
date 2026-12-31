'use client';

import { Fragment, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, ChevronDown, ChevronRight, Info, Target } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { useAuth } from '@/context/AuthContext';
import { staffKeys } from '@/hooks/queries/keys';
import { formatDateTimeIST } from '@/lib/datetime';
import CallsReport from '@/components/staff/calls/CallsReport';
import { wholeRupees } from '@/lib/incentives';
import {
  COUNT_RULE, MAX_REPORT_DAYS, RANGE_PRESETS, minutesText, rangeOf, rangeProblem, weekdayOf,
  type GtmMetrics, type OnCallSetting, type PersonActivity, type RangePreset, type TargetSetting, type TeamActivity,
} from './salesActivity';

/**
 * The GTM team, per person: follow-ups and new leads (against the daily targets), WhatsApp messages,
 * call taps — for any day or range — plus reply time and closing rate. Admin and the
 * GTM head only (the API answers 403 to anyone else). The admin also sets the target.
 */
export default function SalesTeamReport() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [preset, setPreset] = useState<RangePreset>('today');
  const [custom, setCustom] = useState(() => rangeOf('week'));
  const range = preset === 'custom' ? custom : rangeOf(preset);
  const problem = preset === 'custom' ? rangeProblem(custom.from, custom.to) : '';

  const activity = useQuery({
    queryKey: staffKeys.salesActivityTeam(range.from, range.to),
    queryFn: () => apiClient.get<TeamActivity>(`/staff/sales-activity/team?from=${range.from}&to=${range.to}`),
    enabled: !problem,
    placeholderData: keepPreviousData,
    refetchInterval: preset === 'today' ? 60_000 : false,
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Sales team report</h1>
        <p className="text-sm text-gray-500">What each person in GTM did: follow-ups and new leads against the daily targets, WhatsApp messages and calls.</p>
      </div>

      {isAdmin && <TargetEditor />}
      {isAdmin && <TargetEditor field="dailyNewLeads" />}
      {isAdmin && <TargetEditor field="monthlyTeamSales" />}
      {isAdmin && <OnCallEditor />}

      <section className="rounded-lg border border-gray-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Period">
          {RANGE_PRESETS.map((p) => (
            <button
              key={p.key}
              type="button"
              aria-pressed={preset === p.key}
              onClick={() => setPreset(p.key)}
              className={`rounded-full border px-3 py-1 text-sm ${preset === p.key ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-300 text-gray-700 hover:bg-gray-50'}`}
            >
              {p.label}
            </button>
          ))}
        </div>
        {preset === 'custom' && (
          <div className="mt-3 flex flex-wrap items-end gap-3 text-sm">
            <label className="flex flex-col gap-1">From
              <input type="date" value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} className="rounded border border-gray-300 px-2 py-1" />
            </label>
            <label className="flex flex-col gap-1">To
              <input type="date" value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} className="rounded border border-gray-300 px-2 py-1" />
            </label>
            <span className="text-xs text-gray-500">Up to {MAX_REPORT_DAYS} days.</span>
          </div>
        )}
        {problem && <p role="alert" className="mt-3 text-sm text-red-700">{problem}</p>}

        {!problem && activity.isError && (
          <p role="alert" className="mt-4 text-sm text-red-700">Could not load the report. {(activity.error as Error)?.message || ''}</p>
        )}
        {!problem && activity.isPending && <p className="mt-4 text-sm text-gray-500">Loading…</p>}
        {!problem && activity.data && <ActivityTable data={activity.data} />}

        <details className="mt-4 text-xs text-gray-600">
          <summary className="inline-flex cursor-pointer items-center gap-1"><Info className="h-3.5 w-3.5" /> What counts as a follow-up?</summary>
          <p className="mt-2 max-w-2xl">{COUNT_RULE} Call taps count presses of the Call button in the panel; calls made straight from a phone are not seen.</p>
        </details>
      </section>

      {!problem && <CallsReport from={range.from} to={range.to} />}
      <ReplyAndClosing />
      <ReviewAsks />
    </div>
  );
}

function ActivityTable({ data }: { data: TeamActivity }) {
  const [open, setOpen] = useState<string | null>(null);
  const oneDay = data.from === data.to;
  const people = [...data.people].sort((a, b) => b.totals.followUps - a.totals.followUps || a.name.localeCompare(b.name));
  if (people.length === 0) return <p className="mt-4 text-sm text-gray-500">No one is in the GTM team yet.</p>;
  const team = people.reduce((t, p) => ({
    followUps: t.followUps + p.totals.followUps, taken: t.taken + (p.totals.taken ?? 0), messages: t.messages + p.totals.messages, calls: t.calls + p.totals.calls,
  }), { followUps: 0, taken: 0, messages: 0, calls: 0 });

  return (
    <div className="mt-4 overflow-x-auto">
      <p className="mb-2 text-xs text-gray-500">
        {oneDay ? `${weekdayOf(data.from)} ${data.from}` : `${data.from} to ${data.to}`} · daily target {data.target} follow-ups{data.takenTarget ? ` and ${data.takenTarget} new leads` : ''}
      </p>
      <table className="w-full min-w-[640px] text-sm">
        <thead>
          <tr className="border-b border-gray-200 text-left text-xs uppercase tracking-wide text-gray-500">
            <th className="py-2 pr-3 font-medium">Person</th>
            <th className="py-2 pr-3 text-right font-medium">Follow-ups</th>
            <th className="py-2 pr-3 text-right font-medium">New leads taken</th>
            <th className="py-2 pr-3 text-right font-medium">WhatsApp messages</th>
            <th className="py-2 pr-3 text-right font-medium">Call taps</th>
            {!oneDay && <th className="py-2 pr-3 text-right font-medium">Follow-ups a workday</th>}
            {!oneDay && <th className="py-2 pr-3 text-right font-medium">Days at follow-up target</th>}
          </tr>
        </thead>
        <tbody>
          {people.map((p) => (
            <Fragment key={p.id}>
              <PersonRow person={p} target={data.target} takenTarget={data.takenTarget} oneDay={oneDay} open={open === p.id} onToggle={() => setOpen(open === p.id ? null : p.id)} />
              {!oneDay && open === p.id && <PersonDays person={p} target={data.target} takenTarget={data.takenTarget} />}
            </Fragment>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-gray-300 font-semibold text-gray-900">
            <td className="py-2 pr-3">Team</td>
            <td className="py-2 pr-3 text-right tabular-nums">{team.followUps}</td>
            <td className="py-2 pr-3 text-right tabular-nums">{team.taken}</td>
            <td className="py-2 pr-3 text-right tabular-nums">{team.messages}</td>
            <td className="py-2 pr-3 text-right tabular-nums">{team.calls}</td>
            {!oneDay && <td />}
            {!oneDay && <td />}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function PersonRow({ person: p, target, takenTarget, oneDay, open, onToggle }: {
  person: PersonActivity; target: number; takenTarget?: number; oneDay: boolean; open: boolean; onToggle: () => void;
}) {
  const hit = oneDay && p.totals.followUps >= target;
  const taken = p.totals.taken ?? 0;
  const takenHit = oneDay && !!takenTarget && taken >= takenTarget;
  return (
    <tr className="border-b border-gray-100">
      <td className="py-2 pr-3">
        {oneDay ? (
          <span className="font-medium text-gray-900">{p.name || 'Former member'}</span>
        ) : (
          <button type="button" onClick={onToggle} aria-expanded={open} className="inline-flex items-center gap-1 font-medium text-gray-900 hover:underline">
            {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            {p.name || 'Former member'}
          </button>
        )}
        {p.head && <span className="ml-2 rounded bg-gray-100 px-1.5 py-0.5 text-[11px] text-gray-600">Head</span>}
      </td>
      <td className={`py-2 pr-3 text-right tabular-nums ${hit ? 'font-semibold text-green-700' : ''}`}>
        {p.totals.followUps}{oneDay && <span className="text-gray-400"> / {target}</span>}
      </td>
      <td className={`py-2 pr-3 text-right tabular-nums ${takenHit ? 'font-semibold text-green-700' : ''}`}>
        {taken}{oneDay && !!takenTarget && <span className="text-gray-400"> / {takenTarget}</span>}
      </td>
      <td className="py-2 pr-3 text-right tabular-nums">{p.totals.messages}</td>
      <td className="py-2 pr-3 text-right tabular-nums">{p.totals.calls}</td>
      {!oneDay && <td className="py-2 pr-3 text-right tabular-nums">{p.averagePerWorkday}</td>}
      {!oneDay && <td className="py-2 pr-3 text-right tabular-nums">{p.daysAtTarget} of {p.workdays}</td>}
    </tr>
  );
}

function PersonDays({ person, target, takenTarget }: { person: PersonActivity; target: number; takenTarget?: number }) {
  return (
    <tr className="border-b border-gray-100 bg-gray-50">
      <td colSpan={7} className="px-3 py-2">
        <ul aria-label={`${person.name} by day`} className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs lg:grid-cols-3">
          {[...person.days].reverse().map((d) => (
            <li key={d.day} className="flex justify-between gap-2 tabular-nums">
              <span className="text-gray-500">{weekdayOf(d.day)} {d.day.slice(5)}</span>
              <span className="text-gray-800">
                <span className={d.followUps >= target ? 'font-semibold text-green-700' : ''}>{d.followUps} follow-ups</span>
                {' · '}
                <span className={takenTarget && (d.taken ?? 0) >= takenTarget ? 'font-semibold text-green-700' : ''}>{d.taken ?? 0} new</span>
                {' · '}{d.messages} msg · {d.calls} calls
              </span>
            </li>
          ))}
        </ul>
      </td>
    </tr>
  );
}

type ReviewAskStats = { days: number; delivered: number; asked: number; capped: boolean; googleLinkSet: boolean };

/** Review asked / delivered, last 30 days (GET /staff/sales-inbox/reviews/stats). */
function ReviewAsks() {
  const stats = useQuery({
    queryKey: staffKeys.reviewAskStats(),
    queryFn: () => apiClient.get<ReviewAskStats>('/staff/sales-inbox/reviews/stats'),
  });
  const d = stats.data;
  const pct = d && d.delivered > 0 ? Math.round((d.asked / d.delivered) * 100) : null;
  return (
    <section className="rounded-lg border border-gray-200 bg-white p-4 sm:p-5" aria-label="Review asks">
      <h2 className="text-base font-semibold text-gray-900">Review asked / delivered (last 30 days)</h2>
      {stats.isError && <p role="alert" className="mt-3 text-sm text-red-700">Could not load the review numbers.</p>}
      {stats.isPending && <p className="mt-3 text-sm text-gray-500">Loading…</p>}
      {d && (
        <>
          <p className="mt-2 text-3xl font-bold tabular-nums text-gray-900">
            {d.asked} <span className="text-lg font-medium text-gray-500">/ {d.delivered}{d.capped ? '+' : ''}</span>
            {pct !== null && <span className="ml-2 text-base font-medium text-gray-600">({pct}%)</span>}
          </p>
          <p className="mt-1 text-xs text-gray-600">
            Of the orders delivered in the last {d.days} days, how many customers were asked for a review: the
            &quot;Send review request&quot; WhatsApp, or a Call / WhatsApp from the Reviews tab after delivery.
          </p>
          {!d.googleLinkSet && <p className="mt-1 text-xs text-amber-800">The Google review link is not set yet, so messages only link to our own review page.</p>}
        </>
      )}
    </section>
  );
}

const METRIC_DAYS = [7, 30, 90] as const;

/** Reply time + closing rate (GET /staff/gtm-metrics, 7/30/90 days). */
function ReplyAndClosing() {
  const [days, setDays] = useState<(typeof METRIC_DAYS)[number]>(30);
  const metrics = useQuery({
    queryKey: staffKeys.gtmMetrics(days),
    queryFn: () => apiClient.get<GtmMetrics>(`/staff/gtm-metrics?days=${days}`),
    placeholderData: keepPreviousData,
  });
  const people = [...(metrics.data?.people ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <section className="rounded-lg border border-gray-200 bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-gray-900">Reply time and closing rate</h2>
        <div className="flex gap-2" role="group" aria-label="Reply time period">
          {METRIC_DAYS.map((d) => (
            <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}
              className={`rounded-full border px-3 py-1 text-sm ${days === d ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-300 text-gray-700 hover:bg-gray-50'}`}>
              {d} days
            </button>
          ))}
        </div>
      </div>
      {metrics.isError && <p role="alert" className="mt-3 text-sm text-red-700">Could not load reply time and closing rate.</p>}
      {metrics.isPending && <p className="mt-3 text-sm text-gray-500">Loading…</p>}
      {metrics.data && (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="border-b border-gray-200 text-left text-xs uppercase tracking-wide text-gray-500">
                <th className="py-2 pr-3 font-medium">Person</th>
                <th className="py-2 pr-3 text-right font-medium">Average reply time</th>
                <th className="py-2 pr-3 text-right font-medium">Customers responded to</th>
                <th className="py-2 pr-3 text-right font-medium">Paid orders</th>
                <th className="py-2 pr-3 text-right font-medium">Closing rate</th>
              </tr>
            </thead>
            <tbody>
              {people.map((p) => (
                <tr key={p.userId} className="border-b border-gray-100">
                  <td className="py-2 pr-3 font-medium text-gray-900">{p.name}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {minutesText(p.replyTime.avgOfficeMinutes)}
                    {p.replyTime.replies > 0 && <span className="text-gray-400"> ({p.replyTime.replies} replies)</span>}
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">{p.closing.responded}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{p.closing.closed}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{p.closing.ratePercent === null ? '—' : `${p.closing.ratePercent}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <details className="mt-3 text-xs text-gray-600">
            <summary className="inline-flex cursor-pointer items-center gap-1"><Info className="h-3.5 w-3.5" /> How these are worked out</summary>
            <p className="mt-2 max-w-2xl"><strong>Reply time:</strong> {metrics.data.definitions.replyTime}</p>
            <p className="mt-1 max-w-2xl"><strong>Closing rate:</strong> {metrics.data.definitions.closing}</p>
          </details>
        </div>
      )}
    </section>
  );
}

type TargetField = 'dailyFollowUps' | 'dailyNewLeads' | 'monthlyTeamSales';
const TARGET_LABEL: Record<TargetField, string> = {
  dailyFollowUps: 'Daily follow-up target (each person)',
  dailyNewLeads: 'New leads to take a day (each person)',
  monthlyTeamSales: 'Monthly sales target in ₹ (whole GTM team together)',
};
/** The server's limits (models/SalesTargetConfig.js). */
const TARGET_MAX: Record<TargetField, number> = { dailyFollowUps: 500, dailyNewLeads: 500, monthlyTeamSales: 1_000_000_000 };
const shown = (field: TargetField, n: number | undefined) => (field === 'monthlyTeamSales' ? wholeRupees(n ?? 0) : String(n));

/** The admin sets a target: daily follow-ups or new leads for each person, or the team's monthly sales. */
function TargetEditor({ field = 'dailyFollowUps' }: { field?: TargetField }) {
  const queryClient = useQueryClient();
  const max = TARGET_MAX[field];
  const current = useQuery({
    queryKey: staffKeys.salesTarget(),
    queryFn: () => apiClient.get<{ target: TargetSetting }>('/staff/sales-activity/target').then((r) => r.target),
  });
  const [draft, setDraft] = useState('');
  const [message, setMessage] = useState('');
  const save = useMutation({
    mutationFn: (value: number) => apiClient.put<{ target: TargetSetting }>('/staff/sales-activity/target', { [field]: value }),
    onSuccess: (res) => {
      queryClient.setQueryData(staffKeys.salesTarget(), res.target);
      queryClient.invalidateQueries({ queryKey: staffKeys.salesActivity() });
      setDraft('');
      setMessage(`Saved. It is now ${shown(field, res.target[field])}.`);
    },
    onError: (err: Error) => setMessage(err.message || 'Could not save the target.'),
  });
  const value = draft === '' ? String(current.data?.[field] ?? '') : draft;
  const n = Number(value);
  const valid = Number.isInteger(n) && n >= 1 && n <= max;
  const changed = current.data && n !== current.data[field];

  return (
    <section className="rounded-lg border border-gray-200 bg-white p-4 sm:p-5">
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => { e.preventDefault(); if (valid && changed) { setMessage(''); save.mutate(n); } }}
      >
        <label className="flex flex-col gap-1 text-sm">
          <span className="inline-flex items-center gap-1 font-semibold text-gray-900"><Target className="h-4 w-4 text-red-600" /> {TARGET_LABEL[field]}</span>
          <input
            type="number" min={1} max={max} step={1} inputMode="numeric"
            value={value}
            onChange={(e) => { setDraft(e.target.value); setMessage(''); }}
            disabled={current.isPending}
            className={`${field === 'monthlyTeamSales' ? 'w-40' : 'w-28'} rounded border border-gray-300 px-2 py-1`}
          />
        </label>
        <button type="submit" disabled={!valid || !changed || save.isPending}
          className="rounded-lg bg-gray-900 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-40">
          {save.isPending ? 'Saving…' : 'Save'}
        </button>
        {!valid && value !== '' && <span role="alert" className="text-sm text-red-700">A whole number from 1 to {max.toLocaleString('en-IN')}.</span>}
        {message && <span role="status" className="text-sm text-gray-700">{message}</span>}
      </form>
      {current.data?.updatedByName && (
        <p className="mt-2 text-xs text-gray-500">Last changed by {current.data.updatedByName}{current.data.updatedAt ? `, ${formatDateTimeIST(current.data.updatedAt)}` : ''}.</p>
      )}
    </section>
  );
}

/**
 * The admin picks who gets new leads on their phone after office hours (evenings,
 * nights, Sundays) while nobody has the lead. Nobody picked → the GTM head.
 */
function OnCallEditor() {
  const queryClient = useQueryClient();
  const current = useQuery({
    queryKey: staffKeys.leadOnCall(),
    queryFn: () => apiClient.get<{ onCall: OnCallSetting }>('/staff/sales-activity/on-call').then((r) => r.onCall),
  });
  const [draft, setDraft] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const save = useMutation({
    mutationFn: (userId: string) => apiClient.put<{ onCall: OnCallSetting }>('/staff/sales-activity/on-call', { userId }),
    onSuccess: (res) => {
      queryClient.setQueryData(staffKeys.leadOnCall(), res.onCall);
      setDraft(null);
      setMessage(res.onCall.userId ? `Saved. ${res.onCall.name} gets after-hours leads.` : 'Saved. The GTM head gets after-hours leads.');
    },
    onError: (err: Error) => setMessage(err.message || 'Could not save.'),
  });
  const value = draft ?? current.data?.userId ?? '';
  const changed = current.data && value !== (current.data.userId ?? '');

  return (
    <section className="rounded-lg border border-gray-200 bg-white p-4 sm:p-5">
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => { e.preventDefault(); if (changed) { setMessage(''); save.mutate(value); } }}
      >
        <label className="flex flex-col gap-1 text-sm">
          <span className="inline-flex items-center gap-1 font-semibold text-gray-900"><BellRing className="h-4 w-4 text-red-600" /> On call for new leads after 6 pm and on Sundays</span>
          <select
            value={value}
            onChange={(e) => { setDraft(e.target.value); setMessage(''); }}
            disabled={current.isPending}
            className="min-w-56 rounded border border-gray-300 px-2 py-1"
          >
            <option value="">Nobody picked (the GTM head)</option>
            {(current.data?.choices ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <button type="submit" disabled={!changed || save.isPending}
          className="rounded-lg bg-gray-900 px-4 py-1.5 text-sm font-medium text-white disabled:opacity-40">
          {save.isPending ? 'Saving…' : 'Save'}
        </button>
        {message && <span role="status" className="text-sm text-gray-700">{message}</span>}
      </form>
      <p className="mt-2 text-xs text-gray-500">
        In office hours, new leads nobody has go to the GTM head and the GTM leads.
        {current.data?.updatedByName ? ` Last changed by ${current.data.updatedByName}${current.data.updatedAt ? `, ${formatDateTimeIST(current.data.updatedAt)}` : ''}.` : ''}
      </p>
    </section>
  );
}
