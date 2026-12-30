'use client';
/**
 * Phones an employee clocks in from (GET /hr/employees/:id/devices).
 *
 * A second phone change inside the cooldown is refused in the RV Team app
 * ("HR needs to approve this phone") and the phone is parked as waiting. This
 * card is where HR approves it. Never optimistic: the list changes only after
 * the server confirms.
 */
import { Smartphone } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { hrApi } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { describeHrError } from '@/lib/hr/errors';
import type { EmployeeDevice } from '@/lib/hr/types';
import StatusChip from './StatusChip';
import { HrErrorState, HrLoading, hrBtnPrimary, hrCard } from './HrStates';
import { showActionMessage } from '@/components/ui/ActionMessage';
import { deviceMessage, nameOf } from './hrMessages';

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

const phoneName = (d: EmployeeDevice) => d.model || (d.platform === 'ios' ? 'iPhone' : 'Android phone');

export default function DevicesPanel({ employeeId, readOnly = false }: { employeeId: string; readOnly?: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: hrKeys.devices(employeeId), queryFn: () => hrApi.employeeDevices(employeeId), retry: false });
  const approve = useMutation({
    mutationFn: (deviceId: string) => hrApi.approveDevice(employeeId, deviceId),
    onSuccess: (res) => {
      showActionMessage(deviceMessage(employeeId, nameOf(qc, employeeId), phoneName(res.device)));
      return qc.invalidateQueries({ queryKey: hrKeys.devices(employeeId) });
    },
  });

  // Only phones that matter now: the one in use and any waiting for HR.
  const items = (q.data?.items ?? []).filter((d) => d.active || d.pendingApproval);
  const waiting = items.filter((d) => d.pendingApproval);

  return (
    <section className={`${hrCard} p-4`} aria-labelledby="hr-devices">
      <h2 id="hr-devices" className="mb-1 font-bold text-gray-900">Phones</h2>
      {q.isPending ? (
        <HrLoading />
      ) : q.isError ? (
        <HrErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : items.length === 0 ? (
        <p className="text-sm text-gray-500">No phone yet. The first clock-in from the RV Team app sets it.</p>
      ) : (
        <>
          {waiting.length > 0 && (
            <p className="mb-2 text-sm text-amber-800">
              They changed phones twice in a short time, so the new phone needs your approval before they can clock in from it.
            </p>
          )}
          <ul className="divide-y divide-gray-100">
            {items.map((d) => (
              <li key={d.deviceId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="flex items-center gap-2">
                  <Smartphone className="h-4 w-4 text-gray-500" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-medium text-gray-900">{phoneName(d)}</p>
                    <p className="text-xs text-gray-500">{d.pendingApproval ? `Tried on ${when(d.boundAt)}` : `In use since ${when(d.boundAt)}`}</p>
                  </div>
                  {d.pendingApproval ? <StatusChip tone="warn">Waiting for you</StatusChip> : <StatusChip tone="ok">In use</StatusChip>}
                </div>
                {d.pendingApproval && !readOnly && (
                  <button
                    type="button"
                    className={hrBtnPrimary}
                    disabled={approve.isPending}
                    onClick={() => approve.mutate(d.deviceId)}
                  >
                    {approve.isPending && approve.variables === d.deviceId ? 'Approving…' : 'Approve this phone'}
                  </button>
                )}
              </li>
            ))}
          </ul>
          {waiting.length > 0 && <p className="mt-2 text-xs text-gray-500">Approving makes it their only phone; the old one stops working.</p>}
          {approve.isError && (
            <p role="alert" className="mt-2 text-sm text-red-700">{describeHrError(approve.error).message}</p>
          )}
        </>
      )}
    </section>
  );
}
