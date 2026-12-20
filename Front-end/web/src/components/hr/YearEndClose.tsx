'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { describeHrError } from '@/lib/hr/errors';
import { halfDaysNumber, todayIST } from '@/lib/hr/format';
import { HrErrorState, HrLoading, hrBtnGhost, hrBtnPrimary, hrCard, hrTable, hrTd, hrTh } from './HrStates';

/**
 * Year-end carry-forward. Always a preview first (the server works out every
 * figure and writes nothing), then a confirm. Pressing it twice adds nothing:
 * each employee/type/year is closed once (server keys). A year that has not
 * ended yet is refused by the server.
 */
export default function YearEndClose() {
  const qc = useQueryClient();
  const thisYear = Number(todayIST().slice(0, 4));
  const year = thisYear - 1;
  const [showing, setShowing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const preview = useQuery({
    queryKey: hrKeys.yearEndPreview(year),
    queryFn: () => hrApi.yearEndPreview(year),
    enabled: showing,
    retry: false,
    staleTime: 0,
  });
  const close = useMutation({
    mutationFn: () => hrApi.closeLeaveYear(year),
    onSuccess: (r) => {
      setConfirming(false);
      setDone(r.rowsClosed
        ? `Done: ${year} closed. ${halfDaysNumber(r.carriedHalfDays)} days carried into ${year + 1}, ${halfDaysNumber(r.lapsedHalfDays)} days lapsed.`
        : `Nothing new: ${year} was already closed.`);
      qc.invalidateQueries({ queryKey: hrKeys.yearEndPreview(year) });
      qc.invalidateQueries({ queryKey: hrKeys.employees() });
    },
  });
  const p = preview.data;
  return (
    <section aria-labelledby="hr-year-end" className={`${hrCard} mt-6 p-4`}>
      <h2 id="hr-year-end" className="font-bold text-gray-900">Close {year}: carry forward leave</h2>
      <p className="mt-1 text-sm text-gray-600">
        Each paid type&rsquo;s unused days move into {year + 1} up to the type&rsquo;s carry-forward limit; the rest lapse.
        Approve or reject any {year} leave still waiting first. You will see every person&rsquo;s figures before anything changes.
      </p>
      {!showing ? (
        <button type="button" className={`${hrBtnGhost} mt-3`} onClick={() => { setDone(null); setShowing(true); }}>Preview {year} year-end</button>
      ) : preview.isPending ? <HrLoading label="Working it out…" /> : preview.isError ? <HrErrorState error={preview.error} onRetry={() => preview.refetch()} /> : p && (
        <div className="mt-3">
          <p className="text-sm text-gray-800">
            {p.rows.length
              ? <>{p.totals.employees} people: <b>{halfDaysNumber(p.totals.carriedHalfDays)}</b> days carried into {p.nextYear}, <b>{halfDaysNumber(p.totals.lapsedHalfDays)}</b> days lapse.</>
              : <>Nothing left to close for {year}.</>}
            {p.totals.alreadyClosed > 0 && <> {p.totals.alreadyClosed} balance(s) were already closed and are left as they are.</>}
          </p>
          {p.rows.length > 0 && (
            <div className="mt-2 max-h-96 overflow-auto">
              <table className={`${hrTable} min-w-[640px]`}>
                <thead>
                  <tr>
                    <th className={hrTh}>Employee</th><th className={hrTh}>Type</th>
                    <th className={`${hrTh} text-right`}>Left in {year}</th><th className={`${hrTh} text-right`}>Carried to {p.nextYear}</th><th className={`${hrTh} text-right`}>Lapses</th>
                  </tr>
                </thead>
                <tbody>
                  {p.rows.map((r) => (
                    <tr key={`${r.employee}:${r.leaveType}`}>
                      <td className={hrTd}>{r.name || 'Employee'}{r.employeeCode ? <span className="block text-xs text-gray-500">{r.employeeCode}</span> : null}</td>
                      <td className={hrTd}>{r.leaveTypeName || r.leaveTypeCode}</td>
                      <td className={`${hrTd} text-right tabular-nums`}>{halfDaysNumber(r.balanceBefore)}</td>
                      <td className={`${hrTd} text-right tabular-nums`}>{halfDaysNumber(r.carry)}</td>
                      <td className={`${hrTd} text-right tabular-nums`}>{halfDaysNumber(r.lapse)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {p.truncated && <p className="mt-1 text-xs text-gray-500">Showing the first {p.rows.length} rows; the totals cover everyone.</p>}
          {p.rows.length > 0 && (confirming ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-sm text-gray-800">Close {year} for everyone as shown? This can&rsquo;t be undone from here.</span>
              <button type="button" className={hrBtnPrimary} disabled={close.isPending} onClick={() => close.mutate()}>{close.isPending ? 'Closing…' : `Yes, close ${year}`}</button>
              <button type="button" className={hrBtnGhost} disabled={close.isPending} onClick={() => setConfirming(false)}>No</button>
            </div>
          ) : (
            <button type="button" className={`${hrBtnPrimary} mt-3`} onClick={() => setConfirming(true)}>Close {year} as shown</button>
          ))}
        </div>
      )}
      {done && <p role="status" className="mt-2 text-sm text-emerald-800">{done}</p>}
      {close.isError && <p role="alert" className="mt-2 text-sm text-red-700">{describeHrError(close.error).message}</p>}
    </section>
  );
}
