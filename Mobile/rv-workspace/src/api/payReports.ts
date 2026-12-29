/**
 * Pay several supplier payments in one transfer (admin), and the reimbursement report (accounts, admin).
 *   GET  /payment-requests/to-pay/suppliers?q=&method=&sort= · /to-pay/suppliers/:groupId
 *   GET  /courier-partners/to-pay · /to-pay/:id     the same, for courier partners (never mixed with suppliers)
 *   POST /payment-requests/pay-batch   multipart: ids(JSON), batchKey, expectedTotal, method, reference, transactionAt,
 *                                      slipRead, proofReason, proof. The server adds the total up again, checks the
 *                                      screenshot against it, and answers a repeated batchKey with the same payment.
 *   GET  /payment-requests/reimbursements/report?month= · GET/PUT …/reimbursements/settings (the rate: admin only)
 */
import { cleanMoneyText, isMoney } from '../lib/payEdit';
import { payProofProblem, proofFields, type PayProofState } from '../lib/payProof';
import type { Http } from './http';
import { formOf, type PaidMethod, type PayDetail } from './payDesk';
import { withQuery } from './query';
import type { Frame } from './types';

/** `total` never counts payments on hold (`onHoldTotal`). */
export type PayGroup = { id: string; name: string; destination: string; count: number; total: number; onHold: number; onHoldTotal?: number; bankNotice?: unknown; /** Couriers: false when its payments go to different accounts. */ oneTransfer?: boolean };
export type PayWho = 'suppliers' | 'couriers';
export type PayGroupList = { groups: PayGroup[]; summary?: { count: number; total: number; onHoldTotal?: number }; truncated: boolean };
export type PayGroupFull = { id: string; name: string; destination: string; total: number; onHoldTotal?: number; requests: PayDetail[] };
/** The server's limit for one transfer. */
export const MAX_BATCH = 50;

/** Added in paise, as the server compares it. */
export const sumRupees = (amounts: number[]) => amounts.reduce((n, a) => n + Math.round(a * 100), 0) / 100;

export type BatchKey = { key: string; ids: string };
/** One key per intended transfer: kept while the same payments are sent again, new once the ticks change. */
export const batchKeyFor = (now: BatchKey | null, ids: string[], make: () => string): BatchKey => {
  const joined = JSON.stringify(ids);
  return now?.ids === joined ? now : { key: make(), ids: joined };
};

export type BatchInput = { ids: string[]; total: number; method: PaidMethod; reference: string; transactionAt: string; slipToken: string; check: PayProofState; proofReason: string; proof: Frame[] };
export function batchProblem(i: BatchInput, now = Date.now()): string {
  if (!i.ids.length) return 'Tick the payments you are paying.';
  if (i.ids.length > MAX_BATCH) return `One transfer can cover at most ${MAX_BATCH} payments.`;
  const at = Date.parse(i.transactionAt);
  if (!i.transactionAt || Number.isNaN(at)) return 'Pick the date and time the money was sent.';
  if (at > now + 5 * 60_000) return 'The transaction time cannot be in the future.';
  return payProofProblem(i.check, i.proofReason);
}
export const batchFields = (i: BatchInput, key: string): [string, string][] => [
  ['ids', JSON.stringify(i.ids)], ['batchKey', key], ['expectedTotal', String(i.total)], ['method', i.method], ['reference', i.reference.trim()], ['transactionAt', new Date(i.transactionAt).toISOString()],
  ...proofFields(i.check, i.slipToken, i.proofReason),
];

type Sums = { count: number; amount: number; paid: number; waiting: number; km: number };
export type ReimbursementReport = {
  month: string; total: Sums; capped: boolean;
  people: (Sums & { id: string; name: string; teamLabel: string; byType: { fuel: number; food: number; transport: number; other: number } })[];
  tasks: (Sums & { id: string; code: string; title: string })[];
};
export type FuelRate = { fuelRatePerKm: number; updatedAt: string | null; updatedByName: string };
export const rateOf = (text: string): number | null => (isMoney(text) ? Number(cleanMoneyText(text)) : null);

export interface PayReportsApi {
  groups(who: PayWho, params: { q?: string; method?: string; sort?: string }): Promise<PayGroupList>;
  group(who: PayWho, id: string): Promise<PayGroupFull>;
  payBatch(fields: [string, string][], proof: Frame[]): Promise<void>;
  report(month: string): Promise<ReimbursementReport>;
  fuelRate(): Promise<FuelRate>;
  setFuelRate(fuelRatePerKm: number): Promise<FuelRate>;
}
const PR = '/payment-requests';
const TO_PAY: Record<PayWho, string> = { suppliers: `${PR}/to-pay/suppliers`, couriers: '/courier-partners/to-pay' };
export function createPayReportsApi({ http, isWeb }: { http: Http; isWeb: boolean }): PayReportsApi {
  return {
    groups: (who, params) => http.get<PayGroupList>(who === 'couriers' ? TO_PAY.couriers : withQuery(TO_PAY.suppliers, params)),
    group: async (who, id) => (await http.get<{ group: PayGroupFull }>(`${TO_PAY[who]}/${encodeURIComponent(id)}`)).group,
    payBatch: async (fields, proof) => { await http.upload(`${PR}/pay-batch`, await formOf(fields, { proof }, isWeb)); },
    report: async (month) => (await http.get<{ report: ReimbursementReport }>(withQuery(`${PR}/reimbursements/report`, { month }))).report,
    fuelRate: async () => (await http.get<{ settings: FuelRate }>(`${PR}/reimbursements/settings`)).settings,
    setFuelRate: async (fuelRatePerKm) => (await http.put<{ settings: FuelRate }>(`${PR}/reimbursements/settings`, { fuelRatePerKm })).settings,
  };
}

/** Demo mode: nothing is sent. */
export function createMockPayReportsApi(): PayReportsApi {
  let left = [1, 2, 3].map((n) => ({
    id: `pr-batch-${n}`, number: `PR-2026-08${n}`, kind: 'supplier', status: 'approved', statusLabel: 'Approved', amount: n * 1000, itemNames: [`Demo part ${n}`], createdAt: '2026-12-20T06:00:00Z', files: [], history: [],
  }) as unknown as PayDetail);
  let rate: FuelRate = { fuelRatePerKm: 4.5, updatedAt: null, updatedByName: '' };
  const group = (): PayGroupFull => ({ id: 'g1', name: 'Demo Auto Parts', destination: 'Bank XXXX1234', total: sumRupees(left.map((r) => r.amount)), requests: left });
  const sums: Sums = { count: 2, amount: 900, paid: 500, waiting: 400, km: 100 };
  return {
    async groups(who) { if (who === 'couriers') return { groups: [], truncated: false }; const g = group(); return { groups: left.length ? [{ ...g, count: left.length, onHold: 0 }] : [], summary: { count: left.length ? 1 : 0, total: g.total }, truncated: false }; },
    async group() { return group(); },
    async payBatch(fields) { const ids = JSON.parse(Object.fromEntries(fields).ids) as string[]; left = left.filter((r) => !ids.includes(r.id)); },
    async report(month) { return { month, total: sums, capped: false, people: [{ ...sums, id: 'u1', name: 'Demo Staff', teamLabel: 'Operations', byType: { fuel: 450, food: 450, transport: 0, other: 0 } }], tasks: [] }; },
    async fuelRate() { return rate; },
    async setFuelRate(n) { rate = { fuelRatePerKm: n, updatedAt: new Date().toISOString(), updatedByName: 'Demo Admin' }; return rate; },
  };
}
