/**
 * DEV-ONLY demo of the Carkart API, with the real one's rules (same codes, same
 * repeat-safety). No imports from the app, so the tests run the flows against it.
 *
 * To see the hard cases in the demo:
 *   note "lost"  the order is made but its answer never arrives
 *   QT-DEMO03    changes at the moment it is accepted
 *   QT-DEMO04    expired    QT-DEMO05  being changed by sales
 */
import type { Billing, Cart, CartLine, LineState, Order, OrderLine, Quote, SendInput, ShopApi, ShopModel, ShopProduct, ShopProductDetail, Shipping } from './types';

type Fail = (message: string, status: number, code?: string, extra?: Record<string, unknown>) => Error;
type Item = { productId: string; variantId: string | null; quantity: number };
const HOUR = 3600_000;
const SALES_ANSWERS_AFTER = 12_000;

const none: Shipping = { fullName: 'Anu Joseph', phone: '9876543210', houseNumber: 'Shop 4B', addressLine1: 'MG Road, Edappally', addressLine2: '', landmark: '', city: 'Kochi', state: 'Kerala', postalCode: '682024' };

export function createMockShop({ fail, wait = async () => {}, clock = Date.now }: { fail: Fail; wait?: () => Promise<unknown>; clock?: () => number }) {
  const iso = (h = 0) => new Date(clock() + h * HOUR).toISOString();
  const model = (id: string, name: string, pricePaise: number | null, availability: ShopModel['availability'] = 'in'): ShopModel => ({
    id, name, sku: '', image: null, availability, askForPrice: pricePaise === null, pricePaise, breaks: pricePaise ? [{ minQty: 10, pricePaise: pricePaise - 5000 }] : [],
  });
  const product = (id: string, name: string, brand: string, sku: string, pricePaise: number | null, over: Partial<ShopProductDetail> = {}): ShopProductDetail => {
    const models = over.models ?? [];
    const prices = models.flatMap((m) => (m.pricePaise === null ? [] : [m.pricePaise]));
    return {
      id, name, brand, sku, image: null, availability: 'in', askForPrice: models.length ? !prices.length : pricePaise === null, pricePaise,
      fromPricePaise: models.length ? (prices.length ? Math.min(...prices) : null) : pricePaise,
      breaks: pricePaise ? [{ minQty: 10, pricePaise: Math.round(pricePaise * 0.95) }, { minQty: 50, pricePaise: Math.round(pricePaise * 0.9) }] : [],
      models, images: [], summary: 'Made for daily city and highway driving.', specifications: [{ name: 'Warranty', value: '12 months' }], inTheBox: ['1 set', 'Fitting guide'],
      fits: [{ id: 'v1', make: 'Maruti', model: 'Swift', years: '2018 onwards' }], ...over,
    };
  };
  const products: ShopProductDetail[] = [
    product('p1', 'Brake pads, front', 'Brembo', 'BP-F-01', 95000),
    product('p2', 'LED headlamp pair', 'Osram', 'LED-01', null, { models: [model('m1', 'H4', 175000), model('m2', 'H7', 189000), model('m3', 'H11', null)] }),
    product('p3', 'Dash cam 4K, front and rear', '70mai', 'DC-4K', 620000, { availability: 'low' }),
    product('p4', 'Roof rail cross bars', 'Autobacs', 'RR-XB', null),
    product('p5', 'Wiper blade 22 inch', 'Bosch', 'WB-22', 32000, { availability: 'out' }),
    ...Array.from({ length: 24 }, (_, i) => product(`f${i}`, `Cabin air filter ${i + 1}`, 'Bosch', `CF-${100 + i}`, 24000 + i * 500)),
  ];

  let cart: { rev: number; items: Item[] } = { rev: 1, items: [{ productId: 'p1', variantId: null, quantity: 4 }] };
  const quotes: (Quote & { key?: string; cartRev?: number; next?: Partial<Quote> })[] = [];
  const orders: Order[] = [];

  const find = (i: Item) => {
    const p = products.find((x) => x.id === i.productId);
    const m = p?.models.find((x) => x.id === i.variantId);
    return p && (p.models.length ? !!m : !i.variantId) ? { p, m, sold: m ?? p } : null;
  };
  const price = (sold: Pick<ShopProduct, 'pricePaise' | 'breaks'>, qty: number) => sold.breaks.filter((b) => b.minQty <= qty).at(-1)?.pricePaise ?? sold.pricePaise;
  const line = (i: Item): CartLine => {
    const f = find(i);
    const state: LineState = !f ? 'unavailable' : f.sold.availability === 'out' ? 'out_of_stock' : f.sold.askForPrice ? 'ask_for_price' : 'ok';
    const unit = f && state === 'ok' ? price(f.sold, i.quantity) : null;
    return {
      ...i, name: f?.p.name ?? 'Product', model: f?.m?.name ?? null, image: null, state, availability: f?.sold.availability ?? 'out',
      unitPricePaise: unit, linePaise: unit === null ? null : unit * i.quantity, breaks: f?.sold.breaks ?? [], nextBreak: f?.sold.breaks.find((b) => b.minQty > i.quantity) ?? null,
    };
  };
  const view = (): Cart => {
    const lines = cart.items.map(line);
    return { rev: cart.rev, lines, lineCount: lines.length, subtotalPaise: lines.reduce((n, l) => n + (l.linePaise ?? 0), 0), canSend: lines.length > 0 && lines.every((l) => l.state === 'ok') };
  };
  const setItems = (items: Item[]) => { cart = { rev: cart.rev + 1, items }; };
  const asLine = (l: CartLine): OrderLine => ({ productId: l.productId, variantId: l.variantId, name: l.name, model: l.model, image: null, quantity: l.quantity, unitPricePaise: l.unitPricePaise ?? 0, linePaise: l.linePaise ?? 0 });
  const total = (lines: OrderLine[]) => lines.reduce((n, l) => n + l.linePaise, 0);

  const quote = (id: string, number: string, state: Quote['state'], items: Item[], over: Partial<(typeof quotes)[number]> = {}) => {
    const lines = items.map(line).map(asLine);
    return { id, number, version: 1, state, canAccept: state === 'ready', lines, totalPaise: total(lines), isEstimate: state === 'requested', note: '', shippingAddress: none, requestedAt: iso(-20), sharedAt: null, validUntil: null, orderId: null, ...over };
  };
  const newOrder = (id: string, number: string, lines: OrderLine[], over: Partial<Order> = {}): Order => ({
    id, number, placedAt: iso(), status: 'awaiting_payment', lines, subtotalPaise: total(lines), shippingPaise: 0, discountPaise: 0, totalPaise: total(lines),
    company: { legalName: 'Kerala Auto Parts', gstin: '27AAPFU0939F1ZV' }, shippingAddress: none,
    payment: {
      status: 'pending', totalPaise: total(lines), paidPaise: 0, duePaise: total(lines), links: [], bankSlipBeingChecked: false, payLater: null,
      payTo: { method: 'bank', bank: { accountName: 'Demo Account', accountNumber: '000011112222', ifsc: 'DEMO0001234', bankName: 'Demo Bank' }, upiId: '', note: '' },
    },
    progress: null, parcels: [], invoice: null, ...over,
  });

  const li = (productId: string, quantity: number, variantId: string | null = null): Item => ({ productId, variantId, quantity });
  quotes.push(
    quote('q2', 'QT-DEMO02', 'ready', [li('p1', 12), li('p2', 4, 'm1')], { sharedAt: iso(-1), validUntil: iso(24 * 6) }),
    quote('q3', 'QT-DEMO03', 'ready', [li('p3', 2)], { sharedAt: iso(-3), validUntil: iso(24 * 5) }),
    quote('q4', 'QT-DEMO04', 'expired', [li('p1', 2)], { sharedAt: iso(-400), validUntil: iso(-60) }),
    quote('q5', 'QT-DEMO05', 'updating', [li('f1', 20)], { sharedAt: iso(-6) }),
  );
  const cheaper = quotes[1].lines.map((l) => ({ ...l, unitPricePaise: 600000, linePaise: 600000 * l.quantity }));
  quotes[1].next = { version: 2, number: 'QT-DEMO03-v2', lines: cheaper, totalPaise: total(cheaper) };
  const l1 = [line(li('p1', 20)), line(li('f2', 10))].map(asLine);
  const l2 = [line(li('p3', 3)), line(li('p5', 2))].map(asLine);
  orders.push(
    newOrder('o1', 'AB-DEMO01', l1, { placedAt: iso(-5) }),
    newOrder('o2', 'AB-DEMO02', l2, {
      placedAt: iso(-90), status: 'shipped', invoice: { number: 'RV-1', date: iso(-40).slice(0, 10) },
      progress: { current: 'delivered', onHold: false, expectedOn: iso(48).slice(0, 10), steps: [{ key: 'placed', at: iso(-90), done: true }, { key: 'preparing', at: iso(-80), done: true }, { key: 'packed', at: iso(-50), done: true }, { key: 'shipped', at: iso(-40), done: true }, { key: 'delivered', at: null, done: false }] },
      parcels: [{ number: 1, status: 'shipped', courier: 'Demo Courier', trackingNumber: 'D12345678', trackingUrl: 'https://example.com/track', shippedAt: iso(-40), deliveredAt: null, lines: [{ name: l2[0].name, quantity: 3 }], steps: [{ status: 'in_transit', note: 'Reached Coimbatore', at: iso(-12) }] }],
    }),
  );
  orders[0].payment.links = [{ amountPaise: 1000000, url: 'https://example.com/pay', expiresAt: iso(30) }];
  Object.assign(orders[1].payment, { payTo: null, payLater: { dueAt: iso(24 * 9), overdueDays: 0, url: null, urlExpiresAt: null } });

  const openQuote = (id: string) => {
    const q = quotes.find((x) => x.id === id);
    if (!q) throw fail('Not found.', 404, 'NOT_FOUND');
    // Sales answers a new request by itself after a while.
    if (q.state === 'requested' && clock() - Date.parse(q.requestedAt) > SALES_ANSWERS_AFTER) Object.assign(q, { state: 'ready', canAccept: true, isEstimate: false, sharedAt: iso(), validUntil: iso(24 * 7) });
    return q;
  };
  const shape = ({ key: _k, cartRev: _r, next: _n, ...q }: (typeof quotes)[number]): Quote => structuredClone(q);
  const order = (id: string) => {
    const o = orders.find((x) => x.id === id);
    if (!o) throw fail('Not found.', 404, 'NOT_FOUND');
    return o;
  };
  let seq = 1;

  const api: ShopApi = {
    async products(f, cursor) {
      await wait();
      const words = f.q.toLowerCase().split(/\s+/).filter(Boolean);
      const hits = products.filter((p) => words.every((w) => `${p.name} ${p.brand} ${p.sku}`.toLowerCase().includes(w)) && (!f.brand || p.brand === f.brand.value) && (!f.inStock || p.availability !== 'out') && (!f.vehicle || p.fits.some((v) => v.id === f.vehicle?.value)));
      if (f.sort === 'name') hits.sort((a, b) => a.name.localeCompare(b.name));
      const start = Number(cursor ?? 0);
      return { products: hits.slice(start, start + 20), total: hits.length, closeMatches: false, nextCursor: hits.length > start + 20 ? String(start + 20) : null };
    },
    async product(id) {
      await wait();
      const p = products.find((x) => x.id === id);
      if (!p) throw fail('Not found.', 404, 'NOT_FOUND');
      return p;
    },
    async options(kind) {
      await wait();
      if (kind === 'brand') return [...new Set(products.map((p) => p.brand))].sort().map((b) => ({ value: b, label: b }));
      return kind === 'vehicle' ? [{ value: 'v1', label: 'Maruti Swift' }] : [{ value: 'brakes', label: 'Brakes' }, { value: 'lighting', label: 'Lighting' }];
    },
    async cart() {
      await wait();
      return view();
    },
    async setItem(productId, variantId, quantity) {
      await wait();
      const item = { productId, variantId, quantity };
      const same = (i: Item) => i.productId === productId && i.variantId === variantId;
      if (quantity === 0) { if (cart.items.some(same)) setItems(cart.items.filter((i) => !same(i))); return view(); }
      const l = line(item);
      if (!find(item)) throw fail(variantId ? 'That model is no longer sold.' : 'Choose a model first.', 400, 'CHOOSE_MODEL');
      if (l.state === 'out_of_stock') throw fail(`${l.name} is out of stock.`, 409, 'OUT_OF_STOCK');
      if (l.state === 'ask_for_price') throw fail(`${l.name} has no trade price yet. Ask our sales team for a price.`, 409, 'ASK_FOR_PRICE');
      setItems(cart.items.some(same) ? cart.items.map((i) => (same(i) ? item : i)) : [...cart.items, item]);
      return view();
    },
    async sendDetails() {
      await wait();
      const last = quotes.find((q) => q.key);
      return { company: { legalName: 'Kerala Auto Parts', gstin: '27AAPFU0939F1ZV', gstinOk: true }, contact: { name: none.fullName, phone: none.phone }, lastShippingAddress: last?.shippingAddress ?? null, lastBillingAddress: null as Billing | null };
    },
    async send(input: SendInput) {
      await wait();
      const earlier = quotes.find((q) => q.key === input.clientKey);
      if (earlier) {
        if (earlier.cartRev === cart.rev) setItems([]);
        return { quote: shape(earlier), replayed: true };
      }
      if (!/^\d{6}$/.test(input.shippingAddress.postalCode)) throw fail('Enter a valid 6-digit PIN code.', 400, 'INVALID_FIELD', { field: 'shippingAddress.postalCode' });
      const now = view();
      if (!now.lineCount) throw fail('Your cart is empty.', 409, 'CART_EMPTY');
      const lines = now.lines.filter((l) => l.state !== 'ok').map(({ productId, variantId, name, model: m, state }) => ({ productId, variantId, name, model: m, state }));
      if (lines.length) throw fail('Some products in your cart cannot be ordered right now. Remove them and send again.', 409, 'CART_PROBLEMS', { lines });
      const n = seq++;
      const q = quote(`new${n}`, `QT-NEW${String(n).padStart(2, '0')}`, 'requested', cart.items, { key: input.clientKey, cartRev: cart.rev, note: input.note ?? '', shippingAddress: input.shippingAddress, requestedAt: iso() });
      quotes.unshift(q);
      if (/\blost\b/i.test(input.note ?? '')) throw fail('This is taking longer than usual. Check your connection and try again.', 0, 'TIMEOUT');
      setItems([]);
      return { quote: shape(q), replayed: false };
    },
    async quotes() {
      await wait();
      return { quotes: quotes.map((q) => shape(openQuote(q.id))).map(({ lines, ...q }) => ({ ...q, lineCount: lines.length, firstLine: lines[0]?.name ?? '' })), nextCursor: null };
    },
    async quote(id) {
      await wait();
      return shape(openQuote(id));
    },
    async accept(id, version) {
      await wait();
      const q = openQuote(id);
      if (q.state === 'accepted' && q.version === version && q.orderId) return { quote: shape(q), orderId: q.orderId };
      if (q.next) Object.assign(q, q.next, { next: undefined });
      if (q.state === 'expired') throw fail('This quote has expired. Our sales team can send you a new one.', 409, 'QUOTE_EXPIRED');
      if (q.state === 'updating' || q.version !== version) throw fail('This quote was changed. Open it again to see the new one.', 409, 'QUOTE_CHANGED');
      if (q.state !== 'ready') throw fail('Our sales team has not sent the final quote yet.', 409, 'QUOTE_NOT_READY');
      const o = newOrder(`o-${q.id}`, `AB-${q.id.toUpperCase()}`, q.lines, { totalPaise: q.totalPaise, subtotalPaise: q.totalPaise });
      Object.assign(o.payment, { totalPaise: q.totalPaise, duePaise: q.totalPaise });
      orders.unshift(o);
      Object.assign(q, { state: 'accepted', canAccept: false, orderId: o.id, validUntil: null });
      return { quote: shape(q), orderId: o.id };
    },
    async orders() {
      await wait();
      return { orders: orders.map((o) => ({ id: o.id, number: o.number, placedAt: o.placedAt, status: o.status, paymentStatus: o.payment.status, totalPaise: o.totalPaise, lineCount: o.lines.length, firstLine: o.lines[0]?.name ?? '' })), nextCursor: null };
    },
    async order(id) {
      await wait();
      return structuredClone(order(id));
    },
    async again(id) {
      await wait();
      const skipped: { name: string; reason: string }[] = [];
      const items = new Map(cart.items.map((i) => [`${i.productId}:${i.variantId}`, i]));
      for (const l of order(id).lines) {
        const item = { productId: l.productId ?? '', variantId: l.variantId, quantity: l.quantity };
        const { state } = line(item);
        if (state === 'ok') items.set(`${item.productId}:${item.variantId}`, item);
        else skipped.push({ name: l.name, reason: state });
      }
      setItems([...items.values()]);
      return { cart: view(), skipped };
    },
    async invoice(id) {
      await wait();
      if (!order(id).invoice) throw fail('The GST invoice is not ready yet.', 404, 'NO_INVOICE');
      return { url: 'https://example.com/invoice.pdf' };
    },
  };
  return { api, products, orders, quotes };
}
