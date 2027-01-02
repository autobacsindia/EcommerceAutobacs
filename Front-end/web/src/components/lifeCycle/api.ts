/** The order life cycle — /staff/life-cycle. The server decides who may do what (`can`). */
import apiClient from '@/lib/api-client';

export type CustomerCall = { at: string; by: string; needs: string; fitting: boolean; handoverDate: string };
export type LifeCycle = {
  orderId: string;
  /** Sent back with every change, so an edit made from an old copy is refused. 0 = nothing recorded yet. */
  rev: number;
  /** Sold by our team, not bought on the website. */
  teamSale: boolean;
  call: CustomerCall | null;
  waiting: { key: string; team: string; text: string; mine: boolean }[];
  /** Why the goods may not leave yet; '' when nothing holds them. The server refuses the parcel either way. */
  held: string;
  /** A head or an admin let the goods leave before the call. */
  release: { at: string; by: string; reason: string } | null;
  feedback: { at: string; by: string; result: 'good' | 'problem'; note: string } | null;
  can: { call: boolean; release: boolean; feedback: boolean };
  history: { at: string; by: string; team: string; action: string; note: string }[];
};
export type CallInput = { needs: string; fitting: boolean; handoverDate: string };
export type FeedbackInput = { result: 'good' | 'problem'; note: string };
export type CallRow = {
  id: string; orderNumber: string; createdAt: string; orderStatus: string;
  customer: { name: string; phone: string }; city: string; soldBy: string; items: string[];
};

/** `lifeCycle` is null when the order is not in the life cycle: show nothing. */
type Answer = { lifeCycle: LifeCycle | null };
const base = '/staff/life-cycle';
const at = (orderId: string) => `${base}/${encodeURIComponent(orderId)}`;

export const lifeCycleApi = {
  get: (orderId: string) => apiClient.get<Answer>(at(orderId)),
  call: (orderId: string, rev: number, requestId: string, input: CallInput) => apiClient.put<Answer>(`${at(orderId)}/call`, { ...input, rev, requestId }),
  release: (orderId: string, rev: number, requestId: string, reason: string) => apiClient.post<Answer>(`${at(orderId)}/release`, { reason, rev, requestId }),
  feedback: (orderId: string, rev: number, requestId: string, answer: FeedbackInput) => apiClient.put<Answer>(`${at(orderId)}/feedback`, { ...answer, rev, requestId }),
  /** 'calls': not called yet. 'feedback': has it, and was not asked how it went. */
  list: (which: 'calls' | 'feedback', cursor: string) => apiClient.get<{ calls: CallRow[]; nextCursor: string | null }>(`${base}/${which}${cursor ? `?${new URLSearchParams({ cursor })}` : ''}`),
};

export const newRequestId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
