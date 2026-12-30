import { staffKeys } from '@/hooks/queries/keys';
import type { OnOrder } from '@/components/staff/sales/types';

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
  expectedBy?: string | null;
  /** The refund date cannot be moved; staff can only give a new expected date. */
  refundDateFixed?: boolean;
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

/** One on-order booking to decide (Back-end services/onOrderService.js shapeForApprover). */
export interface OnOrderRequest {
  id: string;
  number: string;
  version: number;
  item: string;
  model: string | null;
  custom: boolean;
  customer: string;
  seller: string;
  price: number;
  token: number;
  balance: number;
  listPrice: number | null;
  quoteNotes: string;
  onOrder: Omit<OnOrder, 'link'>;
  canDecide: boolean;
  cannotDecideWhy: string | null;
}

export const preOrderKeys = {
  all: [...staffKeys.all, 'pre-orders'] as const,
  approvals: [...staffKeys.all, 'pre-orders', 'approvals'] as const,
  list: (view: string) => [...preOrderKeys.all, view] as const,
};
