/**
 * Subscriptions and dues — the tools and bills each team pays for, checked by accounts.
 * The same endpoints as RV web (Front-end/web components/payments/subscriptions):
 *   GET  /subscription-dues?status=&due=&team=&q=&cursor=  · /options · /monthly?team= · /:id · /:id/files/:fileId
 *   POST /subscription-dues (multipart)                    add one
 *   PUT  /subscription-dues/:id (multipart: rev + what changed)
 *   POST /subscription-dues/:id/mark-paid (multipart)      ONE expense for this due day; the server refuses a second
 *   POST /subscription-dues/:id/verify · /reject · /archive { rev, reason? }
 * Who may do what is the server's `can`. A stale `rev` is refused (409).
 */
import { looksLikeCardNumber } from '../lib/cardNumber';
import { cleanMoneyText, isMoney } from '../lib/payEdit';
import { richTextToPlain } from '../lib/richText';
import type { Http } from './http';
import { formOf } from './payDesk';
import { withQuery } from './query';
import type { Frame } from './types';

export type DueKind = 'monthly' | 'yearly' | 'one_time';
export type DueMethod = 'card' | 'upi' | 'bank_transfer';
export type PaidVia = 'card' | 'upi' | 'bank' | 'auto_debit';
export type DueFile = { id: string; name: string; contentType: string };
export type BillCycle = {
  id: string; dueDate: string; amount: number; currency: string; estimate: number | null; rupees: number | null;
  state: 'waiting' | 'approved' | 'paid' | 'rejected'; stateLabel: string; expense: { id: string; number: string } | null;
  alreadyPaid: boolean; paidViaLabel: string; paidOn: string; amountReason: string; rejectReason: string; note: string;
  paidByName: string; paidAt: string; invoices: DueFile[];
};
export type Due = {
  id: string; number: string; name: string; purpose: string; team: string; teamLabel: string; kind: DueKind; kindLabel: string;
  /** As billed, in `currency`. For a usage-based bill (`variableAmount`) this is the estimate. */
  amount: number; variableAmount: boolean; currency: string; approxInr: number | null;
  dueDate: string; dueInDays: number; overdue: boolean;
  payment: { method: DueMethod; methodLabel: string; cardLast4: string; autoDebit: boolean };
  billingUrl: string; notes: string; files: DueFile[];
  status: 'pending' | 'verified' | 'rejected'; statusLabel: string; rejectReason: string; verifiedByName: string; verifiedAt: string | null;
  addedByName: string; archived: boolean; rev: number; createdAt: string; current: BillCycle | null; cycles?: BillCycle[];
  history?: { at: string; byName: string; action: string; note: string }[];
  can: { edit: boolean; delete: boolean; verify: boolean; reject: boolean; markPaid: boolean };
};
export type DueOptions = {
  kinds: { value: DueKind; label: string }[]; methods: { value: DueMethod; label: string }[];
  currencies: { code: string; label: string; approxInrPerUnit: number | null }[];
  /** Accounts and the admin: the teams they may add for. Empty for everyone else. */
  teams: { value: string; label: string }[]; team: string | null; paidVia: { value: PaidVia; label: string }[];
};
export type DuePage = { items: Due[]; nextCursor: string | null; summary?: { count: number; capped: boolean } };
export type DueMonth = { month: string; bills: number; rupees: number; unpriced: number };

// ── words ────────────────────────────────────────────────────────────────────

export const moneyIn = (currency: string, n: number) => (currency === 'INR' ? '₹' : `${currency} `) + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
export const dueBill = (s: Pick<Due, 'amount' | 'currency'> & { variableAmount?: boolean }) => `${s.variableAmount ? 'about ' : ''}${moneyIn(s.currency, s.amount)}`;
export function dueIn(days: number): string {
  if (days < 0) return `Overdue by ${-days} day${days === -1 ? '' : 's'}`;
  return days === 0 ? 'Due today' : days === 1 ? 'Due tomorrow' : `Due in ${days} days`;
}
export const paidWith = (p: Due['payment']) => [p.method === 'card' ? `Card ${p.cardLast4}` : p.methodLabel, p.autoDebit ? 'auto-debit' : ''].filter(Boolean).join(' · ');

/** RV web's quick filters. */
export const DUE_VIEWS = [
  { value: 'all', label: 'All' }, { value: 'week', label: 'Due in 7 days' }, { value: 'overdue', label: 'Overdue' },
  { value: 'pending', label: 'Waiting for check' }, { value: 'rejected', label: 'Rejected' }, { value: 'verified', label: 'Verified' },
] as const;
export type DueView = (typeof DUE_VIEWS)[number]['value'];
export const dueParams = (view: DueView, q: string, team = '') => ({
  ...(view === 'week' || view === 'overdue' ? { due: view } : view !== 'all' ? { status: view } : {}), team, q: q.trim(),
});

// ── add / edit ───────────────────────────────────────────────────────────────

export type DueDraft = {
  name: string; purpose: string; team: string; kind: DueKind; variableAmount: boolean; amount: string; currency: string; dueDate: string;
  method: DueMethod; cardLast4: string; autoDebit: boolean; billingUrl: string; notes: string;
};
export const dueDraft = (s?: Due): DueDraft => ({
  name: s?.name ?? '', purpose: s?.purpose ?? '', team: s?.team ?? '', kind: s?.kind ?? 'monthly', variableAmount: s?.variableAmount ?? false,
  amount: s ? String(s.amount) : '', currency: s?.currency ?? 'USD', dueDate: s?.dueDate ?? '', method: s?.payment.method ?? 'card',
  cardLast4: s?.payment.cardLast4 ?? '', autoDebit: s?.payment.autoDebit ?? false, billingUrl: s?.billingUrl ?? '', notes: richTextToPlain(s?.notes ?? ''),
});
/** Which changes send a verified item back to be checked. */
export const dueNeedsCheck = (s: Due, d: DueDraft) => {
  const was = dueDraft(s);
  return s.status === 'verified' && (['amount', 'currency', 'dueDate', 'kind', 'variableAmount', 'method', 'cardLast4', 'autoDebit'] as const).some((k) => d[k] !== was[k]);
};

export function dueProblem(d: DueDraft, item: Due | undefined, o: Pick<DueOptions, 'teams' | 'team'>): string {
  if (d.name.trim().length < 2) return 'Enter the name of the tool or bill (e.g. Railway).';
  if (!item && d.purpose.trim().length < 3) return 'Say what it is for.';
  if (!isMoney(d.amount)) return d.variableAmount ? 'Enter the estimated amount (more than 0).' : 'Enter the amount on the bill.';
  if (d.variableAmount && d.kind === 'one_time') return 'A one-time purchase cannot be usage-based. Choose monthly or yearly.';
  if (!d.dueDate) return 'Enter the next due date.';
  if (d.method === 'card' && !/^\d{4}$/.test(d.cardLast4)) return 'Enter the last 4 digits of the card, only 4 digits.';
  if (d.billingUrl.trim() && !/^https:\/\//i.test(d.billingUrl.trim())) return 'The billing page link must start with https://';
  if ([d.name, d.purpose, d.notes].some(looksLikeCardNumber)) return 'That looks like a full card number. Never type card numbers here: the card is its last 4 digits only.';
  if (o.teams.length && !item && !d.team && !o.team) return 'Choose the team this is for.';
  return '';
}

/** An edit sends only what changed, with the version on screen; an add sends every field. */
export function dueFields(d: DueDraft, item: Due | undefined, removed: string[]): [string, string][] {
  const was = dueDraft(item);
  const changed = (k: keyof DueDraft) => !item || d[k] !== was[k];
  const f: [string, string][] = item ? [['rev', String(item.rev)]] : [];
  const put = (k: keyof DueDraft, v: string) => { if (changed(k)) f.push([k, v]); };
  put('name', d.name.trim()); put('purpose', d.purpose.trim());
  if (d.team) put('team', d.team);
  put('kind', d.kind); put('variableAmount', String(d.variableAmount)); put('amount', cleanMoneyText(d.amount)); put('currency', d.currency); put('dueDate', d.dueDate);
  if (changed('method') || changed('cardLast4') || changed('autoDebit')) {
    f.push(['payment', JSON.stringify({ method: d.method, cardLast4: d.method === 'card' ? d.cardLast4 : '', autoDebit: d.autoDebit })]);
  }
  put('billingUrl', d.billingUrl.trim()); put('notes', d.notes.trim());
  if (removed.length) f.push(['removeFileIds', JSON.stringify(removed)]);
  return f;
}

// ── mark paid ────────────────────────────────────────────────────────────────

export type MarkPaidDraft = { alreadyPaid: boolean; via: PaidVia; paidOn: string; reference: string; amount: string; reason: string; rupees: string; note: string; files: Frame[] };
export const markPaidDraft = (s: Due, today: string): MarkPaidDraft => ({
  alreadyPaid: true, via: s.payment.autoDebit ? 'auto_debit' : s.payment.method === 'bank_transfer' ? 'bank' : s.payment.method,
  paidOn: today, reference: '', amount: s.variableAmount ? '' : String(s.amount), reason: '', rupees: '', note: '', files: [],
});
/** A fixed bill is its own amount; a different figure needs a reason. */
export const amountDiffers = (s: Due, d: MarkPaidDraft) => !s.variableAmount && d.amount.trim() !== '' && Number(cleanMoneyText(d.amount)) !== s.amount;

export function markPaidProblem(s: Due, d: MarkPaidDraft): string {
  if (!isMoney(d.amount)) return s.variableAmount ? 'Enter the actual amount on this bill (more than 0).' : 'Enter the amount paid.';
  if (amountDiffers(s, d) && d.reason.trim().length < 3) return `The bill is ${dueBill(s)}. Say why a different amount was paid (e.g. late fee).`;
  if (s.variableAmount && !d.files.length) return 'Attach the invoice for this bill.';
  if (d.alreadyPaid && !d.paidOn) return 'Pick the day it was paid.';
  if (d.alreadyPaid && s.currency !== 'INR' && !isMoney(d.rupees)) return `Enter the rupees charged for this ${s.currency} bill (from the card or bank statement).`;
  if (looksLikeCardNumber(d.reference) || looksLikeCardNumber(d.note)) return 'That looks like a full card number. Never type card numbers here.';
  return '';
}

export function markPaidFields(s: Due, d: MarkPaidDraft): [string, string][] {
  const f: [string, string][] = [['rev', String(s.rev)], ['alreadyPaid', String(d.alreadyPaid)]];
  if (d.alreadyPaid) {
    f.push(['paidVia', d.via], ['paidOn', d.paidOn]);
    if (d.reference.trim()) f.push(['reference', d.reference.trim()]);
    if (s.currency !== 'INR') f.push(['rupees', cleanMoneyText(d.rupees)]);
  }
  const differs = amountDiffers(s, d);
  if (s.variableAmount || differs) f.push(['amount', cleanMoneyText(d.amount)]);
  if (differs) f.push(['amountReason', d.reason.trim()]);
  if (d.note.trim()) f.push(['note', d.note.trim()]);
  return f;
}

export interface DuesApi {
  list(params: Record<string, string>, cursor: string | null): Promise<DuePage>;
  options(): Promise<DueOptions>;
  monthly(team?: string): Promise<DueMonth[]>;
  get(id: string): Promise<Due>;
  save(id: string | null, fields: [string, string][], invoices: Frame[]): Promise<Due>;
  markPaid(id: string, fields: [string, string][], invoices: Frame[]): Promise<Due>;
  act(s: Pick<Due, 'id' | 'rev'>, action: 'verify' | 'reject' | 'archive', reason: string): Promise<Due>;
}

const enc = encodeURIComponent;
export const duePaths = { one: (id: string) => `/subscription-dues/${enc(id)}`, file: (id: string, fileId: string) => `/api/v1/subscription-dues/${enc(id)}/files/${enc(fileId)}` };

export function createDuesApi({ http, isWeb }: { http: Http; isWeb: boolean }): DuesApi {
  return {
    list: (params, cursor) => http.get<DuePage>(withQuery('/subscription-dues', { ...params, cursor })),
    options: async () => (await http.get<{ options: DueOptions }>('/subscription-dues/options')).options,
    monthly: async (team) => (await http.get<{ months: DueMonth[] }>(withQuery('/subscription-dues/monthly', { team }))).months ?? [],
    get: async (id) => (await http.get<{ item: Due }>(duePaths.one(id))).item,
    save: async (id, fields, invoice) =>
      (await http.upload<{ item: Due }>(id ? duePaths.one(id) : '/subscription-dues', await formOf(fields, { invoice }, isWeb), id ? 'PUT' : 'POST')).item,
    markPaid: async (id, fields, invoice) => (await http.upload<{ item: Due }>(`${duePaths.one(id)}/mark-paid`, await formOf(fields, { invoice }, isWeb))).item,
    act: async (s, action, reason) => (await http.post<{ item: Due }>(`${duePaths.one(s.id)}/${action}`, action === 'verify' ? { rev: s.rev } : { rev: s.rev, reason: reason.trim() })).item,
  };
}
