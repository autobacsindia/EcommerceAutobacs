/**
 * Demo data for the quotation form, customers, past sales and sales ratings
 * (EXPO_PUBLIC_WS_MOCK=1): made up, in memory, nothing sent anywhere. The
 * demo plays the SERVER here, so it is the one place that prices a quotation —
 * the screens never do.
 */
import type { QuoteLeadRef } from '../lib/leadQuote';
import { ApiError } from './http';
import type { Customer, PastSale, PastSaleBody, SalesApi, SalesProduct, SalesQuotation, QuotationBody } from './sales';
import type { Quotation, WorkApi } from './work';
import { mockSaveQuotation } from './workMock';

const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const day = (offsetDays: number) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

const PRODUCTS: SalesProduct[] = [
  { id: 'p1', name: 'Bushwacker Pocket Style Fender Flares', sku: 'BW-PSF', image: '', price: 48000, available: true, variants: [
    { id: 'v1', label: 'Thar 2023', price: 48000, available: true }, { id: 'v2', label: 'Jimny', price: 44500, available: false },
  ] },
  { id: 'p2', name: 'Hella Rallye 4000 LED driving lamp', sku: 'HL-R4000', image: '', price: 18500, available: true, variants: [] },
  { id: 'p3', name: 'ARB Deluxe bull bar', sku: 'ARB-DBB', image: '', price: 96000, available: false, variants: [] },
  { id: 'p4', name: 'Thule roof rack kit', sku: 'TH-RR', image: '', price: 32000, available: true, variants: [] },
];

let customers: Customer[] = [
  { id: 'c1', name: 'Arjun Menon', email: 'arjun@example.test', phone: '9845011122', isGuest: false, createdAt: ago(900), accountType: 'individual', accountTypePending: false, business: null, likelyBusiness: true, changes: [] },
  {
    id: 'c2', name: 'Shree Motors', email: 'accounts@shree.example.test', phone: '9845033344', isGuest: false, createdAt: ago(2000),
    accountType: 'enterprise', accountTypePending: false, business: { legalName: 'Shree Motors Pvt Ltd', tradeName: 'Shree Motors', gstin: '32ABCDE1234F1Z5' }, likelyBusiness: false,
    changes: [{ at: ago(300), byName: 'Demo Accounts', source: 'accounts', from: 'individual', to: 'enterprise', reason: 'Sent GST certificate', before: null, after: { legalName: 'Shree Motors Pvt Ltd', gstin: '32ABCDE1234F1Z5' } }],
  },
  { id: 'c3', name: 'Fatima K', email: null, phone: '9845055566', isGuest: true, createdAt: ago(60), accountType: 'individual', accountTypePending: true, business: null, likelyBusiness: false, changes: [] },
];

function sale(id: string, over: Partial<PastSale>): PastSale {
  return {
    id, saleDate: day(-3), invoiceNo: 'B-1042', customer: { name: 'Vivek Nair', phone: '9845077788', email: '', city: 'Kochi', state: 'Kerala' },
    business: null, vehicle: 'Thar 2022', channel: 'store', items: [{ product: null, name: 'Seat covers', quantity: 1, price: 6500 }],
    itemsTotal: 6500, discount: 500, gstAmount: null, totalAmount: 6000, amountMismatch: false, paymentMethod: 'upi', notes: '',
    soldBy: { id: 'u-me', name: 'Demo Staff' }, enteredBy: 'Demo Staff', enteredAt: ago(70), batchId: null, deleted: null, version: 'v1',
    can: { edit: true, delete: true, restore: false },
    history: [{ at: ago(70), by: 'Demo Staff', action: 'created', changes: [] }],
    ...over,
  };
}
const sale0 = sale('s0', {});
let sales: PastSale[] = [
  sale('s1', {}),
  sale('s2', {
    saleDate: day(-12), invoiceNo: 'B-1031', customer: { name: 'Shree Motors', phone: '9845033344', email: 'accounts@shree.example.test', city: 'Thrissur', state: 'Kerala' },
    business: { legalName: 'Shree Motors Pvt Ltd', gstin: '32ABCDE1234F1Z5' }, channel: 'phone', paymentMethod: 'bank_transfer',
    items: [{ product: 'p2', name: 'Hella Rallye 4000 LED driving lamp', quantity: 2, price: 18000 }], itemsTotal: 36000, discount: 0, gstAmount: 5492, totalAmount: 36000,
    notes: 'Fitted at their garage.',
  }),
];

/** The demo server stores a past sale: amounts as typed; it — not the screen — says whether they disagree. */
function mockSavePastSale(body: PastSaleBody, was?: PastSale): { sale: PastSale; warnings: string[] } {
  const n = (v: string) => Number(String(v).replace(/[₹,\s]/g, ''));
  const items = body.items.map((i) => ({ product: i.product, name: i.name, quantity: n(i.quantity), price: n(i.price) }));
  if (items.some((i) => !(i.quantity >= 1) || !(i.price >= 0))) throw new ApiError('Check the quantity and price of every item.', 400);
  const total = n(body.totalAmount);
  if (!(total >= 0)) throw new ApiError('Enter the total paid.', 400);
  const dup = !was && !('allowDuplicate' in body) && body.invoiceNo && sales.some((s) => !s.deleted && s.invoiceNo === body.invoiceNo);
  if (dup) throw new ApiError(`A sale with bill number ${body.invoiceNo} is already entered. If this is a different sale, save it anyway.`, 409);
  const itemsTotal = items.reduce((s, i) => s + i.quantity * i.price, 0);
  const discount = body.discount ? n(body.discount) : 0;
  const amountMismatch = Math.abs(itemsTotal - discount - total) > 1;
  const now = new Date().toISOString();
  const sale: PastSale = {
    ...(was ?? sale0),
    id: was?.id ?? `s${Date.now()}`, saleDate: body.saleDate, invoiceNo: body.invoiceNo, customer: body.customer,
    business: body.business.legalName || body.business.gstin ? body.business : null, vehicle: body.vehicle, channel: body.channel || null,
    items, itemsTotal, discount, gstAmount: body.gstAmount ? n(body.gstAmount) : null, totalAmount: total, amountMismatch,
    paymentMethod: body.paymentMethod, notes: body.notes, version: now, deleted: null, can: { edit: true, delete: true, restore: false },
    history: [...(was?.history ?? []), { at: now, by: 'Demo Staff', action: was ? 'edited' : 'created', changes: [] }],
  };
  sales = was ? sales.map((s) => (s.id === was.id ? sale : s)) : [sale, ...sales];
  return { sale, warnings: amountMismatch ? ['The items minus the discount do not add up to the total paid — saved as written on the bill.'] : [] };
}

function notFound(what: string): never {
  throw new ApiError(`${what} not found.`, 404);
}

export function createMockSalesApi(work: Pick<WorkApi, 'quotation'>): SalesApi {
  const full = new Map<string, SalesQuotation>();
  let seq = 400;

  /** The demo server's pricing: catalogue price unless a lower offer; whole-rupee discount. */
  function save(body: QuotationBody, was?: SalesQuotation, lead?: QuoteLeadRef): SalesQuotation {
    const items = body.items.map((i) => {
      if ('custom' in i) return { product: null, variantId: null, name: i.name, variantLabel: null, quantity: i.quantity, price: i.price, listPrice: null, custom: true };
      const p = PRODUCTS.find((x) => x.id === i.product);
      if (!p) throw new ApiError('That product is no longer sold.', 409);
      const v = p.variants.find((x) => x.id === i.variantId);
      const list = v ? v.price : p.price;
      if (i.offerPrice != null && (i.offerPrice < 1 || i.offerPrice > list)) throw new ApiError(`The offer for ${p.name} must be between ₹1 and its website price.`, 400);
      const price = i.offerPrice ?? list;
      return { product: p.id, variantId: v?.id ?? null, name: p.name, variantLabel: v?.label ?? null, quantity: i.quantity, price, listPrice: price < list ? list : null, custom: false };
    });
    const subtotal = items.reduce((s, i) => s + i.price * i.quantity, 0);
    const amount = body.discount ? Math.round((subtotal * body.discount.percent) / 100) : 0;
    const percent = body.discount?.percent ?? 0;
    const id = was?.id ?? `qn${seq += 1}`;
    const version = (was?.version ?? 0) + 1;
    const base = was?.number.replace(/-v\d+$/, '') ?? `Q-2026-${seq}`;
    const q: SalesQuotation = {
      id, number: version > 1 ? `${base}-v${version}` : base, version, status: 'open', hold: null,
      customer: { ...body.customer, city: body.shippingAddress.city },
      shippingAddress: body.shippingAddress, items, subtotal,
      discount: body.discount ? { percent, amount, reason: body.discount.reason } : null,
      totalAmount: subtotal - amount,
      approval: {
        state: percent > 10 ? 'needed' : 'not_needed', percent: percent || null, threshold: 10, priceKey: `k${Date.now()}`,
        reason: null, requestedByName: null, requestedAt: null, decidedByName: null, decidedAt: null,
      },
      lead: was?.lead ?? (lead ? { ...lead, name: 'Demo lead' } : null),
      notes: body.notes ?? '', validUntil: new Date(Date.now() + 7 * 86_400_000).toISOString(), salesPerson: 'Demo Staff', orderId: null,
      revisions: was ? [...(was.revisions ?? []), {
        version: was.version, totalAmount: was.totalAmount, discount: was.discount, savedAt: new Date().toISOString(), savedByName: 'Demo Staff', wasAccepted: was.status === 'accepted',
      }] : [],
      createdAt: was?.createdAt ?? new Date().toISOString(), updatedAt: new Date().toISOString(),
      buyer: body.buyer.type === 'enterprise'
        ? { type: 'enterprise', legalName: body.buyer.legalName, gstin: body.buyer.gstin, billingAddress: body.buyer.billingAddress }
        : { type: 'individual', legalName: '', gstin: '', billingAddress: null },
    };
    full.set(id, q);
    mockSaveQuotation(q as Quotation);
    return q;
  }

  function patch(q: SalesQuotation, change: Partial<SalesQuotation>): void {
    const next = { ...q, ...change };
    full.set(q.id, next);
    mockSaveQuotation(next as Quotation);
  }

  return {
    async products(q) {
      await wait();
      const word = q.trim().toLowerCase();
      return word.length < 2 ? [] : PRODUCTS.filter((p) => `${p.name} ${p.sku}`.toLowerCase().includes(word));
    },
    async quotation(id) {
      const saved = full.get(id);
      if (saved) { await wait(); return saved; }
      const q = await work.quotation(id);
      // The fixed demo quotations carry no product ids: their lines open as custom items.
      return {
        ...q,
        items: q.items.map((i) => ({ ...i, custom: true, product: null, variantId: null })),
        buyer: { type: 'individual', legalName: '', gstin: '', billingAddress: null },
        ...(q.status === 'accepted' ? { editAfterAccept: { allowed: false, reason: 'A payment has been received on this order — it can no longer be edited.', payDetailsShared: false } } : {}),
      };
    },
    async createQuotation(body, lead) {
      await wait(400);
      return save(body, undefined, lead);
    },
    async leadQuotations(kind, id) {
      await wait();
      return [...full.values()].filter((q) => q.lead?.kind === kind && q.lead.id === id)
        .map((q) => ({ id: q.id, number: q.number, status: q.status, totalAmount: q.totalAmount, salesPerson: q.salesPerson, createdAt: q.createdAt }));
    },
    async leadPrefill(kind, id) {
      await wait();
      return {
        lead: { kind, id, name: 'Demo lead' },
        prefill: { customer: { name: 'Demo lead', phone: '9800000403', email: '' }, city: '', vehicle: 'Thar', notes: 'Vehicle: Thar', missing: ['city'] },
      };
    },
    async quotesToChase() {
      await wait();
      return {
        quotes: [{ id: 'q1', number: 'Q-2026-0391', customer: { name: 'Arun K' }, salesPerson: 'Demo Staff', totalAmount: 18400, daysSinceSent: 6, daysIdle: 4, validUntil: new Date(Date.now() + 3 * 86_400_000).toISOString() }],
        nextCursor: null, chaseAfterDays: 3, scope: 'mine', summary: { count: 1 },
      };
    },
    async updateQuotation(id, body) {
      await wait(400);
      return save(body, full.get(id) ?? await this.quotation(id));
    },
    async requestApproval(id, reason) {
      await wait();
      const q = full.get(id) ?? await this.quotation(id);
      const next: SalesQuotation = { ...q, approval: { ...q.approval, state: 'pending', reason, requestedByName: 'Demo Staff', requestedAt: new Date().toISOString() } };
      full.set(id, next);
      mockSaveQuotation(next as Quotation);
      return next;
    },

    async acceptQuotation(id) {
      await wait(400);
      const q = full.get(id) ?? await this.quotation(id);
      if (q.status !== 'open') throw new ApiError('This quotation is not open any more.', 409);
      if (q.approval.state !== 'not_needed' && q.approval.state !== 'approved') throw new ApiError('This discount needs approval first.', 409);
      // The demo's one unpaid order stands in for the order the server would create.
      patch(q, { status: 'accepted', orderId: 'o3', hold: null });
      return { orderId: 'o3' };
    },
    async cancelQuotation(id) {
      await wait(300);
      const q = full.get(id) ?? await this.quotation(id);
      if (q.status !== 'open' && q.status !== 'expired') throw new ApiError('Only an open quotation can be cancelled.', 409);
      patch(q, { status: 'cancelled', hold: null });
    },
    async carkartRequest(id, what) {
      await wait(300);
      const q = full.get(id) ?? await this.quotation(id);
      if (!q.partner) throw new ApiError('This quotation did not come from Carkart.', 409);
      patch(q, { salesPerson: 'Demo Staff', partner: what === 'claim' ? { ...q.partner, unclaimed: false } : { ...q.partner, shared: true, sharedAt: new Date().toISOString(), sharedByName: 'Demo Staff' } });
      return this.quotation(id);
    },
    async holdQuotation(id, body) {
      await wait(300);
      const q = full.get(id) ?? await this.quotation(id);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(body.until)) throw new ApiError('Choose a follow-up date', 400);
      patch(q, { hold: { until: `${body.until}T00:00:00+05:30`, note: body.note, by: 'Demo Staff', due: false } });
    },
    async resumeQuotation(id) {
      await wait(300);
      patch(full.get(id) ?? await this.quotation(id), { hold: null });
    },

    async customers({ filter, q }) {
      await wait();
      const word = q?.trim().toLowerCase();
      const rows = customers
        .filter((c) => filter === 'all' || (filter === 'business' ? c.accountType === 'enterprise' : filter === 'personal' ? c.accountType === 'individual' : c.likelyBusiness))
        .filter((c) => !word || `${c.name} ${c.email ?? ''} ${c.phone ?? ''} ${c.business?.gstin ?? ''}`.toLowerCase().includes(word));
      return { customers: rows, nextCursor: null };
    },
    async customer(id) {
      await wait();
      return customers.find((c) => c.id === id) ?? notFound('Customer');
    },
    async setAccountType(id, body) {
      await wait(350);
      const c = customers.find((x) => x.id === id) ?? notFound('Customer');
      if (c.accountType !== body.expectedType) throw new ApiError('Someone changed this account meanwhile. Check it again.', 409);
      const to = body.accountType === 'business' ? 'enterprise' as const : 'individual' as const;
      const business = 'business' in body && body.business ? { ...body.business } : null;
      const next: Customer = {
        ...c, accountType: to, accountTypePending: false, business,
        changes: [{ at: new Date().toISOString(), byName: 'Demo Staff', source: 'accounts', from: c.accountType, to, reason: body.reason, before: c.business, after: business }, ...(c.changes ?? [])],
      };
      customers = customers.map((x) => (x.id === id ? next : x));
      return next;
    },

    async pastSales({ q, deleted }) {
      await wait();
      const word = q?.trim().toLowerCase();
      const rows = sales
        .filter((s) => deleted || !s.deleted)
        .filter((s) => !word || `${s.customer.name} ${s.customer.phone} ${s.invoiceNo}`.toLowerCase().includes(word));
      // The summary total is a fixed demo figure per row set, as the server would send it.
      return { sales: rows, nextCursor: null, summary: { count: rows.length, total: null, capped: false } };
    },
    async pastSale(id) {
      await wait();
      return sales.find((s) => s.id === id) ?? notFound('Sale');
    },
    async deletePastSale(id) {
      await wait(300);
      const s = sales.find((x) => x.id === id) ?? notFound('Sale');
      if (s.deleted) throw new ApiError('This sale is already deleted.', 409);
      sales = sales.map((x) => (x.id === id
        ? { ...x, deleted: { at: new Date().toISOString(), by: 'Demo Staff' }, can: { edit: false, delete: false, restore: true }, history: [...(x.history ?? []), { at: new Date().toISOString(), by: 'Demo Staff', action: 'deleted', changes: [] }] }
        : x));
    },
    async restorePastSale(id) {
      await wait(300);
      const s = sales.find((x) => x.id === id) ?? notFound('Sale');
      if (!s.deleted) throw new ApiError('This sale is not deleted.', 409);
      sales = sales.map((x) => (x.id === id
        ? { ...x, deleted: null, can: { edit: true, delete: true, restore: false }, history: [...(x.history ?? []), { at: new Date().toISOString(), by: 'Demo Staff', action: 'restored', changes: [] }] }
        : x));
    },

    async createPastSale(body) {
      await wait(350);
      return mockSavePastSale(body);
    },
    async updatePastSale(id, body) {
      await wait(350);
      const was = sales.find((s) => s.id === id) ?? notFound('Sale');
      if (was.deleted) throw new ApiError('This sale is deleted. Restore it first.', 409);
      if (body.version !== was.version) throw new ApiError('Someone changed this sale meanwhile. Open it again and repeat your correction.', 409);
      return mockSavePastSale(body, was);
    },
    async pastSaleSellers() {
      await wait();
      return [{ id: 'u-me', name: 'Demo Staff', current: true }, { id: 'u9', name: 'Anil', current: false }];
    },
    async pastSaleTotals() {
      await wait();
      // Fixed demo figures, as the server would send them.
      return { sellers: [{ id: 'u-me', name: 'Demo Staff', sales: 2, value: 42000 }], total: { sales: 2, value: 42000 } };
    },

    async orderRating() { await wait(); return { rating: null, rated: false, canShareLink: true }; },
    async ratingLink() {
      await wait(300);
      const url = 'https://example.test/rate/demo';
      const message = `Hi Demo, thank you for buying from us! How was your experience with our team? Please rate us here (takes 10 seconds): ${url}`;
      return { url, message, whatsappUrl: `https://wa.me/919845011122?text=${encodeURIComponent(message)}`, expiresAt: ago(-24 * 30) };
    },
    async ratings(month) {
      await wait();
      if (!/^\d{4}-\d{2}$/.test(month)) throw new ApiError('Choose a month.', 400);
      return {
        month,
        rows: [
          { salesperson: { id: 'u2', name: 'Rahul', team: 'sales' }, count: 14, average: 4.64, low: 0, flagged: 0 },
          { salesperson: { id: 'u3', name: 'Sneha', team: 'sales' }, count: 9, average: 4.11, low: 1, flagged: 2 },
        ],
      };
    },
  };
}
