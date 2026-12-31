/** Who in Sales can take a call, and calls ringing now (server: services/calls/availability.js, ringAlert.js). */
import { formatTime } from './dates';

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

const TEXT: Record<AvailabilityStatus, string> = { available: 'Available', busy: 'Busy', offline: 'Offline' };

/** "Busy until 11:30 am", "On leave", "Office closed", "Available". */
export function availabilityLine(p: Pick<SalesPersonState, 'status' | 'why' | 'until' | 'setByName'>): string {
  if (p.why === 'leave') return 'On leave';
  if (p.why === 'closed') return 'Office closed';
  return `${TEXT[p.status]}${p.until ? ` until ${formatTime(p.until)}` : ''}${p.setByName ? `, set by ${p.setByName}` : ''}`;
}
