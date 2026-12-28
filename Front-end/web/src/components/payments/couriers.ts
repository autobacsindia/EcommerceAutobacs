import apiClient from '@/lib/api-client';
import { postForm, type PaymentRequest } from './api';
import type { Supplier, SupplierInput } from './suppliers';

/**
 * Courier partners and what we owe them (Back-end routes/courierPartners.js) — kept
 * apart from suppliers (owner, 2026-12-15). Procurement / operations add partners and
 * record payments; accounts approves; the admin pays a partner's approved payments in
 * one transfer (POST /payment-requests/pay-batch). Every figure is the server's.
 */

/** Rupees per partner, worked out by the server. `outstanding` = waiting + approved + on hold. */
export type CourierTotals = {
  waiting: number; approved: number; onHold: number; outstanding: number; paid: number; pendingCount: number;
  /** Already paid by the team, waiting for accounts to check: not in `outstanding`. Absent from an older server. */
  checking?: number;
};

export type CourierPartner = Omit<Supplier, 'can' | 'credit'> & {
  can: { edit: boolean; recordPayment: boolean };
  totals?: CourierTotals;
};

export const courierKeys = {
  all: ['courier-partners'] as const,
  list: (params: Record<string, string>) => [...courierKeys.all, 'list', params] as const,
  /** Under paymentKeys.all ('payment-requests'), so approving / paying refreshes them too. */
  payments: (params: Record<string, string>) => ['payment-requests', 'courier-payments', params] as const,
  groups: () => ['payment-requests', 'to-pay-couriers', 'list'] as const,
  group: (id: string) => ['payment-requests', 'to-pay-couriers', id] as const,
};

export type CourierPage = { partners: CourierPartner[]; nextAfter: string | null; sort: string };
/** `params`: q, status (active / inactive / all), sort (name / newest). */
export const listCourierPartners = (params: Record<string, string>, after = '') => {
  const qs = new URLSearchParams({ status: 'active', ...params, ...(after ? { after } : {}) });
  return apiClient.get<CourierPage>(`/courier-partners?${qs}`);
};
export const saveCourierPartner = async (body: SupplierInput, id?: string) => (id
  ? await apiClient.put<{ partner: CourierPartner }>(`/courier-partners/${encodeURIComponent(id)}`, body)
  : await apiClient.post<{ partner: CourierPartner }>('/courier-partners', body)).partner;
/** Save / replace the partner's payment QR (one photo); QR becomes how we pay them. */
export const uploadCourierQr = async (id: string, file: File, reason = '') => {
  const form = new FormData();
  form.append('qr', file);
  if (reason) form.append('reason', reason);
  return (await postForm<{ partner: CourierPartner }>(`/courier-partners/${encodeURIComponent(id)}/qr`, form)).partner;
};
/** The saved QR picture (streamed by the server, never a public link). */
export const courierQrHref = (id: string, version = '') =>
  `/api/v1/courier-partners/${encodeURIComponent(id)}/qr${version ? `?v=${encodeURIComponent(version)}` : ''}`;
export const setCourierActive = (id: string, active: boolean) =>
  apiClient.post<{ partner: CourierPartner }>(`/courier-partners/${encodeURIComponent(id)}/active`, { active });

export const COURIER_TABS = [
  { value: 'pending', label: 'Pending' },
  { value: 'waiting', label: 'Waiting for accounts' },
  { value: 'approved', label: 'Approved — to pay' },
  { value: 'on_hold', label: 'On hold' },
  { value: 'paid', label: 'Paid' },
  { value: 'closed', label: 'Declined / cancelled' },
  { value: 'incomplete', label: 'Details missing' },
  { value: 'all', label: 'All' },
] as const;

export type CourierPaymentsPage = { requests: PaymentRequest[]; nextCursor: string | null; tab: string };
/** Record a courier expense, or (with `id`) fill in / correct one. Safe to send twice (clientId / formKey). */
export const saveCourierExpense = async (form: FormData, id?: string) => (await postForm<{ request: PaymentRequest }>(
  `/courier-partners/expenses${id ? `/${encodeURIComponent(id)}` : ''}`, form, id ? 'PUT' : 'POST')).request;
/** `params`: tab, partner (id), q, from, to, min, max, sort. Newest first; the server pages with a cursor. */
export const listCourierPayments = (params: Record<string, string>, cursor = '') => {
  const qs = new URLSearchParams({ ...params, ...(cursor ? { cursor } : {}) });
  return apiClient.get<CourierPaymentsPage>(`/courier-partners/payments?${qs}`);
};

export type CourierPayGroup = {
  id: string; name: string; destination: string; count: number;
  /** Ready to pay — held payments are NOT in it (they are `onHoldTotal`). */
  total: number; onHold: number; onHoldTotal: number; bankNotice: boolean;
  /** All ready payments go to one bank / UPI account, so they can be paid together. */
  oneTransfer: boolean;
  oldestAt: string; newestAt: string;
};
export const listCourierPayGroups = () => apiClient.get<{
  groups: CourierPayGroup[]; summary: { count: number; total: number; onHoldTotal: number }; truncated: boolean;
}>('/courier-partners/to-pay');
export const getCourierPayGroup = (id: string) => apiClient.get<{
  group: { id: string; name: string; destination: string; total: number; onHoldTotal?: number; oneTransfer?: boolean; requests: PaymentRequest[] };
}>(`/courier-partners/to-pay/${encodeURIComponent(id)}`);

/** Where the money goes, for the list and the record form. */
export const courierPayLine = (p: Pick<CourierPartner, 'payment'>) => (p.payment.method === 'none'
  ? ''
  : p.payment.method === 'qr'
    ? (p.payment.hasQr ? 'QR code (scan to pay)' : 'QR code — picture not uploaded yet')
  : p.payment.method === 'upi'
    ? `UPI · ${p.payment.upiId}`
    : `${p.payment.bankName || 'Bank'} · ${p.payment.accountName} · A/c ${p.payment.accountNumber || p.payment.accountMasked} · ${p.payment.ifsc || p.payment.swift}`);
