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
  can: { call: boolean };
  history: { at: string; by: string; team: string; action: string; note: string }[];
};
export type CallInput = { needs: string; fitting: boolean; handoverDate: string };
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
  calls: (cursor: string) => apiClient.get<{ calls: CallRow[]; nextCursor: string | null }>(`${base}/calls${cursor ? `?${new URLSearchParams({ cursor })}` : ''}`),
};

export const newRequestId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
