'use client';

import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { dayLabel, minutesLabel, shiftDay, timeLabel, todayIST } from '@/lib/hr/format';
import type { AlarmChoice, AlarmKind, AttendanceReason } from '@/lib/hr/types';
import { STAFF_TEAM_OPTIONS } from '@/lib/staffTeams';
import StatusChip, { type ChipTone } from './StatusChip';
import { PersonCell } from './Initials';
import { teamLabel } from './EmployeesList';
import { useHrList } from './useHrList';
import {
  HrEmpty, HrErrorState, HrLoadMore, HrLoading, HrPageHeader, hrBtnGhost, hrCard, hrField, hrTable, hrTd, hrTh,
} from './HrStates';

export const KIND_LABEL: Record<AlarmKind, string> = {
  clock_in: 'Not clocked in',
  clock_out: 'Not clocked out',
  left_area: 'Left the work site',
};

export const CHOICE_LABEL: Record<AlarmChoice, string> = {
  late: 'Late today',
  not_coming: 'Not coming in',
  working_outside: 'Working outside',
  overtime: 'Still working',
  forgot: 'Forgot to clock out',
  left_early: 'Left early',
  official_work: 'Official work outside',
  on_break: 'On a break',
  left_for_day: 'Left for the day',
  other: 'Something else',
};

const TONE: Partial<Record<AlarmChoice, ChipTone>> = {
  late: 'warn', not_coming: 'bad', forgot: 'warn', left_early: 'warn', left_for_day: 'warn', overtime: 'info', official_work: 'info', working_outside: 'info',
};

/** The extra the person gave: arrival time for "late", how much longer for "still working". */
function detail(r: AttendanceReason): string {
  if (r.choice === 'late' && r.expectedAt) return `Will arrive by ${timeLabel(r.expectedAt)}`;
  if (r.choice === 'overtime' && r.overtimeMinutes) return `Staying ${minutesLabel(r.overtimeMinutes)} more`;
  return '';
}

/**
 * Answers to the RV Team app's attendance alarms for one day: "not clocked in",
 * "not clocked out", "left the work site". Every row and every word is the
 * server's (GET /hr/attendance-reasons, keyset pages, newest first). An exit
 * nobody has answered shows as "No answer"; the team head is told about it.
 */
export default function AttendanceReasons() {
  const [date, setDate] = useState(() => todayIST());
  const [team, setTeam] = useState('');
  const today = todayIST();
  const list = useHrList<AttendanceReason>(hrKeys.reasons(date, team), (cursor) => hrApi.attendanceReasons({ date, team: team || undefined, cursor }));
  const rows = list.rows;

  return (
    <div className="max-w-6xl">
      <HrPageHeader
        title={`Alarm reasons · ${dayLabel(date)}`}
        sub="What people answered when the app's attendance alarm rang. Late does not change pay; it is for information."
        actions={(
          <>
            <label className="sr-only" htmlFor="hr-reasons-team">Team</label>
            <select id="hr-reasons-team" value={team} onChange={(e) => setTeam(e.target.value)} className={`${hrField} w-auto`}>
              <option value="">All teams</option>
              {STAFF_TEAM_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <button type="button" className={hrBtnGhost} aria-label="Previous day" onClick={() => setDate((d) => shiftDay(d, -1))}><ChevronLeft className="h-4 w-4" aria-hidden="true" /></button>
            <button type="button" className={hrBtnGhost} aria-label="Next day" disabled={date >= today} onClick={() => setDate((d) => shiftDay(d, 1))}><ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
          </>
        )}
      />
      {list.isError ? <HrErrorState error={list.error} onRetry={() => list.refetch()} /> : list.isPending ? <HrLoading /> : !rows.length ? (
        <HrEmpty title="No alarm answers this day">When someone is late, stays back, or leaves the work site while clocked in, their answer shows here.</HrEmpty>
      ) : (
        <div className={`${hrCard} overflow-x-auto`}>
          <table className={`${hrTable} min-w-[820px]`}>
            <thead>
              <tr>
                <th className={hrTh}>Employee</th>
                <th className={hrTh}>Alarm</th>
                <th className={hrTh}>Answer</th>
                <th className={hrTh}>Reason</th>
                <th className={`${hrTh} text-right`}>Time</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className={hrTd}>
                    <PersonCell name={r.employee?.name || 'Former employee'} sub={[r.employee?.employeeCode, r.employee ? teamLabel(r.employee.team) : ''].filter(Boolean).join(' · ')} />
                  </td>
                  <td className={hrTd}>{KIND_LABEL[r.kind] ?? r.kind}</td>
                  <td className={hrTd}>
                    {r.choice ? (
                      <StatusChip tone={TONE[r.choice] ?? 'muted'}>{CHOICE_LABEL[r.choice] ?? r.choice}</StatusChip>
                    ) : (
                      <StatusChip tone="bad">No answer</StatusChip>
                    )}
                    {r.headNotified ? <span className="ml-2 text-xs text-gray-500">Team head told</span> : null}
                  </td>
                  <td className={`${hrTd} max-w-[360px]`}>
                    {detail(r) ? <span className="block text-xs font-semibold text-gray-700">{detail(r)}</span> : null}
                    <span className="whitespace-pre-wrap break-words">{r.reason || '—'}</span>
                  </td>
                  <td className={`${hrTd} text-right tabular-nums text-xs text-gray-600`}>
                    <span className="block">{timeLabel(r.eventAt)}</span>
                    {r.answeredAt && r.answeredAt !== r.eventAt ? <span className="block text-gray-400">answered {timeLabel(r.answeredAt)}</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <HrLoadMore hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()} />
        </div>
      )}
      <p className="mt-3 text-xs text-gray-500">Alarms are switched on or off, and the break length set, in Work sites &amp; settings.</p>
    </div>
  );
}
