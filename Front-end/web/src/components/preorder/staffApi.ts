import { staffKeys } from '@/hooks/queries/keys';

export type PreOrderStage = 'can_cancel' | 'waiting_stock' | 'balance_due' | 'overdue' | 'paid' | 'closed';

/** One booking on the staff list (Back-end services/preOrderStaffService.js shapeRow). */
export interface StaffBooking {
  id: string;
  bookingId: string;
  stage: PreOrderStage;
  customer: { name: string; phone: string; city: string };
  product: string;
  vehicle: string;
  modifications: string;
  price: number;
  token: number;
  freight: number | null;
  balance: number;
  confirmedAt: string;
  cancelUntil: string;
  outerDate: string;
  readyAt: string | null;
  balanceDueAt: string | null;
  payUrl: string | null;
  /** The outer date has passed: the customer may cancel for a full refund. */
  lateCancel: boolean;
  refund: { state: 'due' | 'processing' | 'failed' | 'completed'; amount: number; problem: string } | null;
  decisions: { action: 'ready' | 'more_time' | 'token_kept' | 'extended' | 'cancelled'; at: string; by: string; note: string }[];
  /** What the server allows THIS person to do now. The screen never works it out itself. */
  can: { ready: boolean; moreTime: boolean; keepToken: boolean; extend: boolean; cancel: boolean; refund: boolean; recordRefund: boolean };
}

export const preOrderKeys = {
  all: [...staffKeys.all, 'pre-orders'] as const,
  list: (view: string) => [...preOrderKeys.all, view] as const,
};
