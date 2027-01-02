/**
 * The filters a list offers: the same choices and the same query names as RV web's
 * list, so both ask the server the same question. Nothing is filtered on the phone.
 * Tested in tests/listFilters.test.ts.
 */
import { cameInRange } from './leadFilters';
import { istDate } from './dates';

export type FilterOption = { value: string; label: string; count?: number };
export type FilterDef = {
  /** The server's query name. A day filter is sent as from + to instead. */
  key: string;
  label: string;
  /** The choice that sends nothing. */
  allLabel: string;
  options: readonly FilterOption[];
  days?: boolean;
  /** Day filters: also offers "Choose dates". The two dates are kept under `<key>From` and `<key>To`. */
  custom?: boolean;
  /** An amount range, sent as min + max (kept under those names). */
  amount?: boolean;
  /** Sent only together with a date range (which date the range is about). */
  withDates?: boolean;
  /** Day filters: the server's two names, when they are not from and to. */
  range?: readonly [from: string, to: string];
};
/** What a list adds to its request. Empty values are never sent (api/query.ts). */
export type ListQuery = Record<string, string>;

/** Hot soup's kinds of work, in RV web's words. */
export const SOUP_SOURCES: Record<string, string> = {
  order: 'Orders', task: 'Tasks & job cards', meta_lead: 'Meta leads', lead: 'Website leads', quotation: 'Quotations',
  payment_request: 'Payments & expenses', bank_transfer: 'Bank transfers', extra_charge: 'Extra charges', return: 'Returns & refunds',
  supplier_return: 'Supplier returns', leave: 'Leave', enquiry: 'Procurement enquiries', problem: 'Problems log', gst_invoice: 'GST invoices',
  order_installer: 'Installers',
  life_cycle: 'Customer calls',
  order_feedback: 'Customer feedback',
};

const NEWEST = 'Newest first';
export const DAY_OPTIONS: readonly FilterOption[] = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'week', label: 'Last 7 days' },
  { value: 'month', label: 'Last 30 days' },
  { value: 'quarter', label: 'Last 90 days' },
];
/** The day filter's choice that opens two date boxes. */
export const CUSTOM_DAYS = 'custom';
/** The amount filter's one choice: it opens the two amount boxes. */
export const AMOUNT_RANGE = 'range';
const day = (label: string, allLabel = 'Any day'): FilterDef => ({ key: 'days', label, allLabel, options: DAY_OPTIONS, days: true });
const dates = (label: string): FilterDef => ({ ...day(label), options: [...DAY_OPTIONS, { value: CUSTOM_DAYS, label: 'Choose dates' }], custom: true });
const AMOUNT: FilterDef = { key: 'amount', label: 'Amount', allLabel: 'Any amount', options: [{ value: AMOUNT_RANGE, label: 'Choose amounts' }], amount: true };
const sort = (allLabel: string, ...options: FilterOption[]): FilterDef => ({ key: 'sort', label: 'Sort', allLabel, options });
const OLDEST = { value: 'oldest', label: 'Oldest first' };
const HIGH = { value: 'amount_desc', label: 'Amount: high to low' };
const LOW = { value: 'amount_asc', label: 'Amount: low to high' };
const seller = (options: readonly FilterOption[] = []): FilterDef[] =>
  options.length ? [{ key: 'seller', label: 'Salesman', allLabel: 'Any salesman', options }] : [];
const some = (def: FilterDef): FilterDef[] => (def.options.length ? [def] : []);

const SOURCE: FilterDef = { key: 'source', label: 'Sold by', allLabel: 'Website + salesmen', options: [{ value: 'website', label: 'Website orders' }, { value: 'sales', label: 'Salesman orders' }] };
const STEP: FilterDef = {
  key: 'step', label: 'Stage', allLabel: 'All stages', options: [
    { value: 'stock_check', label: 'New Order' },
    { value: 'to_ship', label: 'In Stock' },
    { value: 'own_stock', label: 'Our Warehouse' },
    { value: 'payment_pending', label: 'Payment Pending' },
    { value: 'with_supplier', label: 'Ordered From Supplier' },
    { value: 'customer_decision', label: 'Out of stock — ask customer' },
    { value: 'customer_payment', label: 'Product changed — customer to pay first' },
    { value: 'preorder_wait', label: 'Pre-order — do not buy yet' },
    { value: 'accounts_approval', label: 'Refund — waiting for accounts' },
    { value: 'shipped', label: 'Dispatched' },
  ],
};
const ETA: FilterDef = {
  key: 'eta', label: 'Expected delivery', allLabel: 'All delivery dates', options: [
    { value: 'due_today', label: 'Due today' },
    { value: 'overdue', label: 'Overdue' },
    { value: 'overdue_no_reason', label: 'Overdue — no reason given' },
    { value: 'none', label: 'No delivery date set' },
  ],
};

export type FilterChoices = {
  sellers?: FilterOption[]; people?: FilterOption[]; categories?: FilterOption[]; statuses?: FilterOption[]; teams?: FilterOption[];
};

export const listFilters = {
  /** Paid orders (processing / delivered). The payment filter is for those who follow pay-later orders. */
  paidOrders: (payLater = false): FilterDef[] => [
    sort(NEWEST, OLDEST, HIGH, LOW),
    ...(payLater ? [{ key: 'payment', label: 'Payment', allLabel: 'Paid + pay later', options: [{ value: 'paid', label: 'Customer already paid' }, { value: 'pay_later', label: 'Pay later (not paid yet)' }] }] : []),
    SOURCE, dates('Ordered on'), AMOUNT,
  ],
  /** A salesperson's orders. The salesman filter is for those who see everyone's. */
  salesOrders: (c: FilterChoices = {}): FilterDef[] => [
    sort(NEWEST, OLDEST, HIGH, LOW),
    { key: 'paid', label: 'Payment', allLabel: 'Paid or not', options: [{ value: 'paid', label: 'Paid' }, { value: 'unpaid', label: 'Not paid yet' }] },
    ...seller(c.sellers), dates('Ordered on'),
  ],
  suppliersOwe: (): FilterDef[] => [
    sort('Promised most recently first', { value: 'oldest', label: 'Promised longest ago first' }, HIGH, LOW),
    { key: 'kind', label: 'Kind', allLabel: 'Any kind', options: [{ value: 'credit_note', label: 'Credit note' }, { value: 'refund', label: 'Refund to us' }, { value: 'free_replacement', label: 'Free replacement' }] },
  ],
  delayPeople: (teams: readonly FilterOption[]): FilterDef[] => [
    ...some({ key: 'team', label: 'Team', allLabel: 'All teams', options: teams }),
    { key: 'control', label: 'Late because', allLabel: 'Late for any reason', options: [{ value: 'inside', label: 'Inside our control (incl. no reason)' }, { value: 'outside', label: 'Outside our control' }] },
    dates('Due'),
  ],
  soupBoard: (teams: readonly FilterOption[]): FilterDef[] => [
    ...some({ key: 'team', label: 'Team', allLabel: 'All teams', options: teams.length ? [...teams, { value: 'unassigned', label: 'Unassigned' }, { value: 'admins', label: 'Admin to act' }] : [] }),
    { key: 'subject', label: 'Kind of work', allLabel: 'Everything', options: Object.entries(SOUP_SOURCES).map(([value, label]) => ({ value, label })) },
  ],
  workQueue: (deliveries: boolean): FilterDef[] => [sort(NEWEST, OLDEST), ...(deliveries ? [ETA] : []), STEP, SOURCE, dates('Ordered on')],
  /** `paidTab`: the server opens the Paid list on the latest payment, every other list on the newest. */
  payments: (c: FilterChoices = {}, showPaidBy = false, paidTab = false): FilterDef[] => [
    paidTab
      ? sort('Latest payment first', { value: 'newest', label: NEWEST }, { value: 'oldest', label: 'Oldest first (waiting longest)' }, HIGH, LOW)
      : sort(NEWEST, { value: 'oldest', label: 'Oldest first (waiting longest)' }, HIGH, LOW),
    ...some({ key: 'team', label: 'Team', allLabel: 'All teams', options: c.teams ?? [] }),
    { key: 'kind', label: 'Type', allLabel: 'Suppliers + expenses', options: [{ value: 'supplier', label: 'Supplier payments' }, { value: 'expense', label: 'Expenses' }] },
    ...some({ key: 'category', label: 'Expense for', allLabel: 'Any expense', options: c.categories ?? [] }),
    ...some({ key: 'by', label: 'Raised by', allLabel: 'Anyone', options: c.people ?? [] }),
    ...(showPaidBy ? [{
      key: 'method', label: 'Paid by', allLabel: 'Any payment method', options: [
        { value: 'bank', label: 'Bank transfer' }, { value: 'upi', label: 'UPI' }, { value: 'card', label: 'Card' }, { value: 'cheque', label: 'Cheque' },
        { value: 'cash', label: 'Cash' }, { value: 'razorpay', label: 'Razorpay' }, { value: 'other', label: 'Other' },
      ],
    }] : []),
    dates('Dates'),
    { key: 'dateOf', label: 'Which date', allLabel: 'Raised on', options: [{ value: 'paid', label: 'Paid on' }], withDates: true },
    AMOUNT,
  ],
  customerMoney: (): FilterDef[] => [sort(NEWEST, OLDEST), dates('Date')],
  bankTransfers: (c: FilterChoices = {}): FilterDef[] => [
    sort('Newest recorded first', { value: 'oldest', label: 'Oldest recorded first' }, { value: 'paid_recent', label: 'Latest paid date first' }, HIGH, LOW),
    ...seller(c.sellers), { key: 'dateOf', label: 'Which date', allLabel: 'Date paid', options: [{ value: 'recorded', label: 'Date recorded' }] }, day('Date'),
  ],
  returns: (): FilterDef[] => [
    sort(NEWEST, { value: 'oldest', label: 'Waiting longest first' }),
    {
      key: 'reason', label: 'Reason', allLabel: 'Any reason', options: [
        { value: 'wrong_item', label: 'Wrong item shipped' },
        { value: 'transit_damage', label: 'Damaged in transit' },
        { value: 'manufacturing_defect', label: 'Manufacturing defect' },
        { value: 'missing_part', label: 'Missing part' },
        { value: 'wrong_fitment_info', label: 'Website said it fits, but it does not' },
        { value: 'installer_damage', label: 'Damaged by our installer' },
        { value: 'ordered_wrong', label: 'Ordered the wrong model or size' },
        { value: 'changed_mind', label: 'Changed their mind' },
      ],
    },
    { key: 'origin', label: 'Came from', allLabel: 'Raised anywhere', options: [{ value: 'website', label: 'Website' }, { value: 'staff', label: 'Raised by the team' }, { value: 'recorded', label: 'Recorded by admin' }] },
    dates('Raised on'),
  ],
  /** Only on the On hold tab, where every quotation has a follow-up date (the server ignores that order elsewhere). */
  quotations: (c: FilterChoices = {}, onHoldTab = false): FilterDef[] => [
    sort(NEWEST, OLDEST, HIGH, LOW, ...(onHoldTab ? [{ value: 'follow_up', label: 'Follow-up date (soonest)' }] : [])),
    ...seller(c.sellers), day('Created on'),
  ],
  problems: (c: FilterChoices = {}, solvedTab = false): FilterDef[] => [
    sort(NEWEST, OLDEST, { value: 'updated', label: 'Recently updated' }),
    ...(solvedTab ? [] : some({ key: 'status', label: 'Status', allLabel: 'Any status', options: c.statuses ?? [] })),
    ...some({ key: 'team', label: 'Department', allLabel: 'All departments', options: c.teams ?? [] }),
    day('Reported on'),
  ],
  suppliers: (): FilterDef[] => [
    sort('Name A–Z', { value: 'newest', label: 'Recently added' }, { value: 'updated', label: 'Recently edited' }),
    { key: 'method', label: 'Paid by', allLabel: 'Bank or UPI', options: [{ value: 'bank', label: 'Bank account' }, { value: 'upi', label: 'UPI' }, { value: 'none', label: 'Not added yet' }] },
    { key: 'changed', label: 'Bank details', allLabel: 'Any bank details', options: [{ value: 'recent', label: 'Changed in the last 30 days' }] },
  ],
  supplierRatings: (): FilterDef[] => [
    { key: 'rating', label: 'Rating', allLabel: 'Any rating', options: [{ value: 'good', label: 'Consistently good' }, { value: 'mixed', label: 'Mixed' }, { value: 'poor', label: 'Often poor' }, { value: 'few', label: 'Too few ratings to judge' }, { value: 'none', label: 'No ratings yet' }] },
    sort('Best rated first', { value: 'worst', label: 'Lowest rated first' }, { value: 'most', label: 'Most ratings first' }, { value: 'name', label: 'Name A–Z' }),
  ],
  supplierOrders: (): FilterDef[] => [dates('Order date')],
  /** Marketing: every website and sales order, to look at only. */
  /** `features`: the parts of the site this person's list covers (the server says). */
  siteErrors: (features: readonly FilterOption[] = []): FilterDef[] => [
    ...(features.length > 1 ? [{ key: 'feature', label: 'Feature', allLabel: 'Every feature', options: features }] : []), dates('Last happened'),
  ],
  /** Marketing's list of every order. `sellers`: GET /staff/attribution/sellers. */
  siteOrders: (sellers: readonly FilterOption[] = []): FilterDef[] => [
    sort(NEWEST, OLDEST, HIGH, LOW),
    { key: 'status', label: 'Status', allLabel: 'Any status', options: [{ value: 'awaiting_payment', label: 'Awaiting payment' }, { value: 'processing', label: 'Processing' }, { value: 'shipped', label: 'Shipped' }, { value: 'delivered', label: 'Delivered' }, { value: 'returned', label: 'Returned' }, { value: 'cancelled', label: 'Cancelled' }] },
    {
      key: 'paymentStatus', label: 'Payment', allLabel: 'Paid, waiting or refunded', options: [
        { value: 'paid', label: 'Paid' }, { value: 'pending', label: 'Waiting for payment' }, { value: 'refunded', label: 'Refunded' }, { value: 'failed,cancelled,expired', label: 'Unpaid / abandoned' },
      ],
    },
    { key: 'seller', label: 'Sold by', allLabel: 'Website + salesmen', options: [{ value: 'website', label: 'Website orders' }, ...sellers] },
    { ...dates('Ordered on'), range: ['startDate', 'endDate'] },
    AMOUNT,
  ],
  /** `reps`: the sales names a lead can belong to (GET /leads/reps). */
  siteLeads: (reps: readonly FilterOption[] = []): FilterDef[] => [
    sort(NEWEST, { value: 'score', label: 'Best leads (score)' }, { value: 'updated', label: 'Recently active' }, OLDEST, { value: 'recent_contact', label: 'Recently contacted' }, { value: 'follow_up', label: 'Follow-up date' }),
    {
      key: 'source', label: 'Source', allLabel: 'All sources', options: [
        { value: 'consultation', label: 'Consultancy' },
        { value: 'payment_pending', label: 'Left at checkout' },
        { value: 'payment_failed', label: 'Payment failed' },
        { value: 'payment_cancelled', label: 'Payment cancelled' },
        { value: 'order_cancelled', label: 'Order cancelled' },
        { value: 'cart_abandoned', label: 'Abandoned cart' },
        { value: 'backorder_waitlist', label: 'Backorder waitlist' },
        { value: 'whatsapp_chat', label: 'WhatsApp chat' },
        { value: 'partner_application', label: 'Partner application' },
        { value: 'instagram_comment', label: 'Instagram comment' },
        { value: 'instagram_dm', label: 'Instagram message' },
        { value: 'phone_call', label: 'Phone call' },
        { value: 'qr_coupon', label: 'QR coupon' },
        { value: 'gift_coupon', label: 'Gift coupon' },
        { value: 'dormant_user', label: 'Never purchased' },
      ],
    },
    { key: 'status', label: 'Status', allLabel: 'All statuses', options: [{ value: 'new', label: 'New' }, { value: 'contacted', label: 'Contacted' }, { value: 'qualified', label: 'Qualified' }, { value: 'won', label: 'Won' }, { value: 'lost', label: 'Lost' }] },
    { key: 'hasPurchased', label: 'Bought before', allLabel: 'Anyone', options: [{ value: 'true', label: 'Existing customers' }, { value: 'false', label: 'Never bought' }] },
    { key: 'followUpDue', label: 'Follow-up', allLabel: 'Any follow-up', options: [{ value: 'true', label: 'Follow-up due' }] },
    { key: 'neverContacted', label: 'Contact', allLabel: 'Contacted or not', options: [{ value: 'true', label: 'Never contacted' }] },
    { key: 'reopened', label: 'Came back', allLabel: 'First time or back', options: [{ value: 'true', label: 'Reopened' }] },
    ...some({ key: 'rep', label: 'Owner', allLabel: 'Any owner', options: reps }),
    { ...dates('Came in'), range: ['createdFrom', 'createdTo'] },
  ],
  /** `sellers`: only for those who manage every sale (accounts, admin). Null = no salesman filter. */
  pastSales: (sellers: { id: string; name: string; current: boolean }[] | null = null): FilterDef[] => [
    sort('Newest sale first', { value: 'oldest', label: 'Oldest sale first' }, HIGH, LOW),
    ...(sellers ? [{
      key: 'seller', label: 'Salesman', allLabel: 'Everyone',
      options: [{ value: 'none', label: 'No salesman' }, ...sellers.map((s) => ({ value: s.id, label: `${s.name}${s.current ? '' : ' (former)'}` }))],
    }] : []),
    { key: 'channel', label: 'How sold', allLabel: 'Sold any way', options: [{ value: 'store', label: 'Store' }, { value: 'phone', label: 'Phone' }, { value: 'whatsapp', label: 'WhatsApp' }, { value: 'home_visit', label: 'Home visit' }, { value: 'event', label: 'Event' }, { value: 'other', label: 'Other' }] },
    { key: 'payment', label: 'Paid by', allLabel: 'Paid any way', options: [{ value: 'cash', label: 'Cash' }, { value: 'upi', label: 'UPI' }, { value: 'card', label: 'Card' }, { value: 'bank_transfer', label: 'Bank transfer' }, { value: 'cheque', label: 'Cheque' }, { value: 'other', label: 'Other' }] },
  ],
};

/** A typed rupee amount for min / max. Anything that is not a plain amount is left out, never sent. */
export function amountQuery(min: string, max: string): ListQuery {
  const ok = (s: string) => /^\d+(\.\d+)?$/.test(s.trim());
  return { ...(ok(min) ? { min: min.trim() } : {}), ...(ok(max) ? { max: max.trim() } : {}) };
}

/** The longest search text any of these lists accepts. */
const MAX_SEARCH = 60;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** Digits with an optional decimal part, the only amount the server reads. */
const RUPEES = /^\d{1,9}(\.\d{1,2})?$/;

/** The first and last day a day filter stands for; either may be left open. */
function rangeOf(d: FilterDef, choice: string, values: Readonly<Record<string, string>>, today: string): { from?: string; to?: string } {
  if (choice !== CUSTOM_DAYS) return cameInRange(choice, today);
  const read = (v?: string) => (v && DATE.test(v) ? v : undefined);
  return { from: read(values[`${d.key}From`]), to: read(values[`${d.key}To`]) };
}

/** What is wrong with the two boxes of a range, in plain words; '' when nothing is. */
export function rangeProblem(d: FilterDef, values: Readonly<Record<string, string>>): string {
  if (d.amount && values[d.key]) {
    const [lo, hi] = [values.min?.trim() ?? '', values.max?.trim() ?? ''];
    if ((lo && !RUPEES.test(lo)) || (hi && !RUPEES.test(hi))) return 'Type the amount in digits, like 1500.';
    if (lo && hi && Number(lo) > Number(hi)) return 'The first amount is higher than the second, so nothing can match.';
  }
  if (d.custom && values[d.key] === CUSTOM_DAYS) {
    const { from, to } = rangeOf(d, CUSTOM_DAYS, values, '');
    if (from && to && from > to) return 'The first day is after the last day, so nothing can match.';
  }
  return '';
}

/**
 * What to send: the search text and the picked choices. A choice this list no
 * longer offers (another tab was picked) is left out, never sent and refused.
 */
export function filterQuery(defs: readonly FilterDef[], values: Readonly<Record<string, string>>, q: string, today = istDate()): ListQuery {
  const out: ListQuery = {};
  const word = q.trim().slice(0, MAX_SEARCH);
  if (word) out.q = word;
  for (const d of defs) {
    const v = values[d.key];
    if (!v || !d.options.some((o) => o.value === v)) continue;
    if (d.days) {
      const { from, to } = rangeOf(d, v, values, today);
      const [a, b] = d.range ?? ['from', 'to'];
      if (from) out[a] = from;
      if (to) out[b] = to;
    }
    else if (d.amount) {
      for (const k of ['min', 'max']) {
        const n = values[k]?.trim() ?? '';
        if (RUPEES.test(n)) out[k] = n;
      }
    }
    else out[d.key] = v;
  }
  // "Paid on" is about the dates: without any it would change nothing, so it is not sent.
  for (const d of defs) if (d.withDates && !out.from && !out.to) delete out[d.key];
  return out;
}

/** Is anything narrowing the list? An order alone hides nothing. */
export const isNarrowed = (query: ListQuery) => Object.keys(query).some((k) => k !== 'sort');
