'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { AlarmClock, Award, Flame, Info, MessageCircle, Phone, Target, UserPlus } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffKeys } from '@/hooks/queries/keys';
import {
  COUNT_RULE, leftText, newLeadsText, progressOf, streakText, weekdayOf, type MyDay,
} from './salesActivity';

const RING = 2 * Math.PI * 42;

/** A progress ring with its name under it: how much of today's target is done. */
function Ring({ done, target, label, what }: { done: number; target: number; label: string; what: string }) {
  const p = progressOf(done, target);
  const complete = p >= 1;
  return (
    <div className="flex shrink-0 flex-col items-center gap-1">
      <svg viewBox="0 0 100 100" className="h-28 w-28" role="img" aria-label={`${done} of ${target} ${what} today`}>
        <circle cx="50" cy="50" r="42" fill="none" stroke="currentColor" strokeWidth="10" className="text-gray-100" />
        <circle
          cx="50" cy="50" r="42" fill="none" stroke="currentColor" strokeWidth="10" strokeLinecap="round"
          strokeDasharray={RING} strokeDashoffset={RING * (1 - p)} transform="rotate(-90 50 50)"
          className={`transition-[stroke-dashoffset] duration-700 ${complete ? 'text-emerald-500' : 'text-red-600'}`}
        />
        <text x="50" y="48" textAnchor="middle" className="fill-gray-900 text-[22px] font-bold">{done}</text>
        <text x="50" y="66" textAnchor="middle" className="fill-gray-500 text-[11px]">of {target}</text>
      </svg>
      <span aria-hidden className="text-xs font-semibold text-gray-700">{label}</span>
    </div>
  );
}

/**
 * GTM: today's targets, game-style — a ring each for follow-ups and new leads, how many are left, the streak,
 * badges and the last 7 days. Updates when a follow-up, message or call is recorded
 * (those invalidate staffKeys.salesActivity) and every minute. Badges are for fun only:
 * they are not Roav Points.
 */
export default function DailyTargetCard({ compact = false }: { compact?: boolean }) {
  const q = useQuery({
    queryKey: staffKeys.salesActivityMe(),
    queryFn: () => apiClient.get<MyDay>('/staff/sales-activity/me'),
    refetchInterval: 60_000,
    staleTime: 15_000,
  });
  if (q.isLoading) {
    return <div aria-busy="true" className="h-36 animate-pulse rounded-xl border border-gray-200 bg-gray-50" />;
  }
  if (q.isError || !q.data) {
    return <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">Could not load today&apos;s target. It will try again in a minute.</p>;
  }
  const d = q.data;
  const maxWeek = Math.max(d.target, ...d.week.map((w) => w.followUps), 1);
  return (
    <section aria-label="Today's targets" className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center gap-4">
        <div className="mx-auto flex gap-4 sm:mx-0">
          <Ring done={d.followUps} target={d.target} label="Follow-ups" what="follow-ups done" />
          <Ring done={d.taken} target={d.takenTarget} label="New leads" what="new leads taken" />
        </div>
        <div className="min-w-0 flex-1 basis-56 space-y-1.5">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-gray-900">
            <Target className="h-4 w-4 text-red-600" aria-hidden /> Today&apos;s follow-ups
          </p>
          <p className={`text-lg font-bold ${d.left <= 0 ? 'text-emerald-700' : 'text-gray-900'}`}>{leftText(d)}</p>
          <p className="flex items-center gap-1.5 text-sm text-gray-700">
            <Flame className={`h-4 w-4 ${d.streak > 0 ? 'text-orange-500' : 'text-gray-300'}`} aria-hidden />
            {streakText(d.streak, d.streakCapped)}
          </p>
          <p className="flex flex-wrap gap-3 text-sm">
            <span className={`inline-flex items-center gap-1 font-medium ${d.takenLeft <= 0 ? 'text-emerald-700' : 'text-gray-800'}`}>
              <UserPlus className="h-4 w-4" aria-hidden />{newLeadsText(d)}
            </span>
            {d.overdue !== null && (
              <span className={`inline-flex items-center gap-1 font-medium ${d.overdue > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                <AlarmClock className="h-4 w-4" aria-hidden />{d.overdue > 0 ? `${d.overdue} follow-up${d.overdue === 1 ? '' : 's'} overdue` : 'Nothing overdue'}
              </span>
            )}
          </p>
          <p className="flex flex-wrap gap-3 text-xs text-gray-600">
            <span className="inline-flex items-center gap-1"><MessageCircle className="h-3.5 w-3.5" aria-hidden />{d.messages} WhatsApp messages</span>
            <span className="inline-flex items-center gap-1"><Phone className="h-3.5 w-3.5" aria-hidden />{d.calls} call taps</span>
          </p>
        </div>
        {!compact && (
          <ol aria-label="Last 7 days" className="flex h-24 items-end gap-1.5">
            {d.week.map((w) => (
              <li key={w.day} className="flex w-7 flex-col items-center gap-1" title={`${w.day}: ${w.followUps} follow-ups`}>
                <span className="text-[10px] text-gray-500">{w.followUps}</span>
                <span
                  className={`w-full rounded-t ${w.followUps >= d.target ? 'bg-emerald-500' : 'bg-red-200'}`}
                  style={{ height: `${Math.max(3, Math.round((w.followUps / maxWeek) * 56))}px` }}
                />
                <span className="text-[10px] text-gray-500">{weekdayOf(w.day)}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
      {d.badges.length > 0 && (
        <ul aria-label="Badges" className="mt-3 flex flex-wrap gap-2">
          {d.badges.map((b) => (
            <li key={b.key} title={b.hint} className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">
              <Award className="h-3.5 w-3.5" aria-hidden />{b.label}
            </li>
          ))}
        </ul>
      )}
      {compact ? (
        <Link href="/team/follow-ups" className="mt-3 inline-block text-sm font-medium text-red-700 hover:underline">Open follow-ups →</Link>
      ) : (
        <details className="mt-3 text-xs text-gray-600">
          <summary className="inline-flex cursor-pointer items-center gap-1"><Info className="h-3.5 w-3.5" aria-hidden />What counts?</summary>
          <p className="mt-1">{COUNT_RULE} Badges are for fun. They are not Roav Points.</p>
        </details>
      )}
    </section>
  );
}
