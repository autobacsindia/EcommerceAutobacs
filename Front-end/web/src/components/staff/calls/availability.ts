/** Who in Sales can take a call: shapes and words (server: services/calls/availability.js). */
import { formatTimeIST } from '@/lib/datetime';

export type AvailabilityStatus = 'available' | 'busy' | 'offline';
export type SalesPersonState = {
  userId: string; name: string; head: boolean; me: boolean;
  status: AvailabilityStatus; why: '' | 'set' | 'leave' | 'closed'; until: string | null; setByName: string;
};
export type AvailabilityBoard = { people: SalesPersonState[]; mine: SalesPersonState | null; canSetOthers: boolean };
export type LiveCall = {
  id: string; phone: string; customerName: string; startedAt: string; leadId: string | null; with: string;
  orders: { id: string; ref: string; status: string }[];
};

export const AVAILABILITY_TEXT: Record<AvailabilityStatus, string> = { available: 'Available', busy: 'Busy', offline: 'Offline' };
export const AVAILABILITY_DOT: Record<AvailabilityStatus, string> = { available: 'bg-emerald-600', busy: 'bg-amber-500', offline: 'bg-gray-400' };

/** "Busy until 11:30 am", "On leave", "Office closed", "Available". */
export function availabilityLine(p: Pick<SalesPersonState, 'status' | 'why' | 'until' | 'setByName'>): string {
  if (p.why === 'leave') return 'On leave';
  if (p.why === 'closed') return 'Office closed';
  const until = p.until ? ` until ${formatTimeIST(p.until)}` : '';
  return `${AVAILABILITY_TEXT[p.status]}${until}${p.setByName ? `, set by ${p.setByName}` : ''}`;
}
