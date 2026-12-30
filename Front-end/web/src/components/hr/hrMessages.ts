/**
 * What HR reads after an action (components/ui/ActionMessage). Facts come from the
 * server's answer. Never a salary, a bonus amount, a document's contents or a phone id.
 */
import type { QueryClient } from '@tanstack/react-query';
import { quoted, type ActionMessageInput } from '@/components/ui/ActionMessage';
import { hrKeys } from '@/lib/hr/keys';
import { halfDaysLabel, leaveWhen, monthLabel } from '@/lib/hr/format';
import type { Employee, LeaveRequest } from '@/lib/hr/types';

/** The person's name, from the page already open on them. */
export const nameOf = (qc: QueryClient, employeeId: string): string =>
  qc.getQueryData<{ employee: Employee }>(hrKeys.employee(employeeId))?.employee?.name || 'this person';

export const documentMessage = (employeeId: string, who: string, kind: string, fileName: string): ActionMessageInput => ({
  id: `hr-doc:${employeeId}`, title: `${kind} added for ${who}`, detail: `File: ${fileName}. It is kept in their documents.`,
});

/** Not even the typed reason: people write the new amount in it. */
export const salaryMessage = (employeeId: string, who: string, from: string): ActionMessageInput => ({
  id: `hr-salary:${employeeId}`, title: `New salary saved for ${who}`,
  detail: `It starts from ${monthLabel(from)}.`, next: 'payroll uses it from that month.',
});

const leaveFacts = (r: LeaveRequest) => `${r.leaveTypeName || r.leaveTypeCode || 'Leave'}, ${leaveWhen(r)} (${halfDaysLabel(r.halfDays)}).`;

export function leaveAppliedMessage(who: string, r: LeaveRequest): ActionMessageInput {
  const id = `hr-leave:${r.id}`;
  if (r.status === 'approved') return { id, title: `Leave approved for ${who}`, detail: leaveFacts(r) };
  return {
    id, title: `Leave sent for approval for ${who}`, detail: leaveFacts(r),
    next: r.status === 'pending_head' ? 'their team head approves it, then HR.' : 'approve it in Leave requests.',
  };
}

export const leaveCancelledMessage = (who: string, r: LeaveRequest, reason: string, wasApproved: boolean): ActionMessageInput => ({
  id: `hr-leave:${r.id}`, title: `Leave cancelled for ${who}`,
  detail: `${leaveFacts(r)} Reason: ${quoted(reason)}.${wasApproved ? ' The days are back in their balance.' : ''}`,
});

export const balanceMessage = (employeeId: string, who: string, type: string, deltaHalfDays: number, reason: string): ActionMessageInput => ({
  id: `hr-balance:${employeeId}`, title: `Leave balance corrected for ${who}`,
  detail: `${type}: ${halfDaysLabel(Math.abs(deltaHalfDays))} ${deltaHalfDays < 0 ? 'taken away' : 'added'}. Reason: ${quoted(reason)}.`,
});

export const deviceMessage = (employeeId: string, who: string, phone: string): ActionMessageInput => ({
  id: `hr-device:${employeeId}`, title: `New phone approved for ${who}`,
  detail: `${phone} is now their only phone. The old one stops working.`, next: 'they can clock in from it.',
});

export const siteMessage = (site: { id: string; name: string; radiusM: number }, isNew: boolean): ActionMessageInput => ({
  id: `hr-site:${site.id}`, title: isNew ? `Work site ${site.name} added` : `Work site ${site.name} updated`,
  detail: `Staff can clock in within ${site.radiusM} metres of its centre.`,
});

/** "Late grace is now 15 min. Payday is now 5." from the fields the server was sent. */
export const settingsMessage = (id: string, title: string, lines: string[], next?: string): ActionMessageInput => ({
  id: `hr-settings:${id}`, title, detail: lines.map((l) => `${l}.`).join(' '), next,
});
