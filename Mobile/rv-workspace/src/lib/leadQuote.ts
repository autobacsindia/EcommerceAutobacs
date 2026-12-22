/**
 * Quotations made from a lead, and "Quotes to chase" (RV web: leads/LeadQuotes,
 * sales/QuotesToChase; server: leadQuoteService, listQuotesToChase). Pure:
 * paths, shapes and wording. No price or total is worked out here. Tested in
 * tests/leadQuote.test.ts.
 */
import type { QuotationStatus } from '../api/work';
import { emptyForm, type QuotationForm } from './sales';

export type QuoteLeadKind = 'lead' | 'meta';
export type QuoteLeadRef = { kind: QuoteLeadKind; id: string };
export type QuoteLead = QuoteLeadRef & { name: string };
export type LeadQuote = { id: string; number: string; status: QuotationStatus; totalAmount: number; salesPerson: string | null; createdAt: string };
export type LeadPrefill = {
  lead: QuoteLead;
  prefill: { customer: { name: string; phone: string; email: string }; city: string; vehicle: string; notes: string; missing: ('name' | 'phone' | 'city')[] };
};
export type QuoteToChase = {
  id: string; number: string; customer: { name?: string }; salesPerson: string | null; totalAmount: number;
  daysSinceSent: number; daysIdle: number; validUntil: string;
};
export type QuoteChasePage = {
  quotes: QuoteToChase[]; nextCursor: string | null; chaseAfterDays: number; scope: 'mine' | 'team';
  summary?: { count: number; capped?: boolean };
};

const enc = encodeURIComponent;
export const leadQuotePaths = {
  list: (kind: QuoteLeadKind, id: string) => `/staff/sales/leads/${kind}/${enc(id)}/quotations`,
  prefill: (kind: QuoteLeadKind, id: string) => `/staff/sales/leads/${kind}/${enc(id)}/quote-prefill`,
  chase: (cursor?: string | null) => `/staff/sales/quotations-to-chase${cursor ? `?cursor=${enc(cursor)}` : ''}`,
};

/** The lead named in the screen's link, or null when the link does not name one properly. */
export function leadRefOf(kind: unknown, id: unknown): QuoteLeadRef | null {
  return (kind === 'lead' || kind === 'meta') && typeof id === 'string' && id ? { kind, id } : null;
}

/** An empty form with what the lead already holds. The items and prices stay for the seller. */
export function formForLead(p: LeadPrefill['prefill']): QuotationForm {
  const form = emptyForm();
  return {
    ...form,
    customer: { ...form.customer, name: p.customer.name, phone: p.customer.phone, email: p.customer.email },
    address: { ...form.address, city: p.city },
    notes: p.notes,
  };
}

const MISSING = { name: 'name', phone: 'mobile number', city: 'city' };
/** "The lead has no mobile number or city. Ask the customer." — '' when nothing is missing. */
export function missingLine(missing: LeadPrefill['prefill']['missing']): string {
  const words = missing.map((m) => MISSING[m]).filter(Boolean);
  if (!words.length) return '';
  const list = words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} or ${words[words.length - 1]}`;
  return `The lead has no ${list}. Ask the customer.`;
}

const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
export function chaseText(first: QuoteChasePage, shown: number): { title: string; hint: string } {
  return {
    title: `Quotes to chase (${first.summary?.count ?? shown}${first.summary?.capped ? '+' : ''})`,
    hint: `Open quotations with nothing done for ${days(first.chaseAfterDays)} or more${first.scope === 'team' ? ' — the whole team' : ''}. Oldest first. Call the customer, then edit, hold, accept or cancel.`,
  };
}
export const chaseLine = (q: Pick<QuoteToChase, 'daysSinceSent' | 'daysIdle'>) => ({
  sent: `Sent ${days(q.daysSinceSent)} ago`, idle: `Nothing done for ${days(q.daysIdle)}`,
});
