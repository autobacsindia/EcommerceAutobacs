/**
 * The payments linked to a task or a project (RV web's "Reimbursements" and
 * "Money" boxes). The server decides who sees them and adds them up; the check
 * here only saves a request it would refuse.
 */
import type { Me } from '../api/types';

export type LinkedMoneyAsk = { kind: 'task' | 'project'; id: string; people: (string | null)[] };

/** A task: whoever created or is doing it. A project: its owner. And Accounts and the admin. */
export function maySeeLinkedMoney(me: Pick<Me, 'id' | 'role' | 'staff'>, ask: Pick<LinkedMoneyAsk, 'people'>): boolean {
  if (me.role === 'admin') return true;
  if (me.role !== 'staff' || !me.staff) return false;
  return me.staff.team === 'accounts' || ask.people.includes(me.id);
}

const WORDS: Record<string, string> = {
  submitted: 'Waiting for accounts', approved: 'Approved', on_hold: 'On hold', paid: 'Paid', declined: 'Declined', cancelled: 'Cancelled', incomplete: 'Details missing',
};
export const linkedStatus = (status: string) => WORDS[status] ?? status;
export const linkedTone = (status: string): 'ok' | 'bad' | 'warn' | 'grey' =>
  status === 'paid' ? 'ok' : status === 'declined' ? 'bad' : status === 'cancelled' ? 'grey' : 'warn';
