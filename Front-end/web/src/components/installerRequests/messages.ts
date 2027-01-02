import { STAFF_TEAM_LABELS, type StaffTeam } from '@/lib/staffTeams';
import type { ActionMessageInput } from '@/components/ui/ActionMessage';
import { dayText, type OrderInstaller, type StepName } from './api';

export const teamName = (team: string) => STAFF_TEAM_LABELS[team as StaffTeam] ?? team;

const SAID: Record<StepName, string> = {
  customer: 'The customer’s date is saved',
  ask: 'GTM has been asked for another date',
  agree: 'The date is confirmed with the installer',
  before: 'The product check is saved',
  release: 'The product may go to the garage now',
  arrived: 'The product is marked as delivered to the installer',
  after: 'The check with the installer is saved',
  problem: 'The product problem is reported',
  resolve: 'The product problem is closed',
  fitted: 'The installation is marked as completed',
  handover: 'The vehicle is marked as delivered to the customer',
  undo: 'The last step was taken back',
};

/** What a saved step says: what happened, the day it is about, and who acts next. */
export function stepMessage(step: StepName, { orderId, journey: j }: OrderInstaller): ActionMessageInput {
  const held = !!j?.problem && !j.problem.closed;
  const date = { customer: j?.customer, agree: j?.agreed, arrived: j?.arrived, fitted: j?.fitted, handover: j?.handover }[step as 'customer']?.date;
  const next = (j?.waiting ?? []).map((w) => `${teamName(w.team)}: ${w.text}`).join('. ');
  return {
    id: `installer:${orderId}`,
    title: SAID[step],
    ...(date ? { detail: `Date: ${dayText(date)}.` } : {}),
    ...(held ? { tone: 'warning' as const, detail: 'The installation is on hold until the problem is closed.' } : {}),
    next: next ? `${next}.` : 'Nothing more is waiting on this installation.',
  };
}
