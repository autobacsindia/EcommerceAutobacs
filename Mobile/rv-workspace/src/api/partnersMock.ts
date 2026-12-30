/**
 * Demo data for Supplier partners (EXPO_PUBLIC_WS_MOCK=1), in memory. Nothing is
 * sent anywhere. Every figure is a fixed demo number — margins and suggested
 * prices are never worked out here; the demo "floor" refusal is a canned rule
 * (a typed price under the demo row's fixed `floorPrice`).
 */
import { ApiError } from './http';
import type {
  MarginRuleRow, MarginRules, PartnerAccount, PartnerListing, PartnerStockRow, PartnersApi, PriceOverride, PriceReview, WebsiteCategory,
} from './partners';

const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const now = () => new Date().toISOString();

const account = (id: string, over: Partial<PartnerAccount>): PartnerAccount => ({
  id, companyName: 'Ravi Motors', contactName: 'Ravi Kumar', email: 'ravi@example.test', phone: '9800000201', city: 'Coimbatore',
  status: 'in_review', submittedAt: ago(20), reviewedAt: null, reviewedByName: '', supplierId: null,
  address: '14 Avinashi Road', gstin: '33ABCDE1234F1Z5', pan: 'ABCDE1234F', reviewNote: '', createdAt: ago(22),
  documents: { gstCertificate: { contentType: 'image/jpeg' }, cancelledCheque: null },
  bank: { accountName: 'Ravi Motors', accountNumber: '50100000004412', accountLast4: '4412', ifsc: 'HDFC0000123', upiId: '' },
  possibleSuppliers: [{ id: 's1', name: 'Ravi Motors (Coimbatore)', gstin: '33ABCDE1234F1Z5', phone: '9800000201', accountMasked: '••••4412', ifsc: 'HDFC0000123', upiId: '' }],
  linkedSupplier: null,
  ...over,
});

const accounts: PartnerAccount[] = [
  account('pa1', {}),
  account('pa2', { companyName: 'Om Auto Parts', contactName: 'Suresh', email: 'om@example.test', phone: '9800000202', city: 'Chennai', status: 'approved', supplierId: 's2', reviewedAt: ago(300), reviewedByName: 'Demo Staff', possibleSuppliers: [], linkedSupplier: { id: 's2', name: 'Om Auto Parts', bankChangedAt: null } }),
  account('pa3', { companyName: 'Kovai Lights', contactName: 'Mani', email: 'kovai@example.test', phone: '9800000203', status: 'suspended', supplierId: 's3', reviewNote: 'Stock was wrong three times this month.', possibleSuppliers: [] }),
];

const listing = (id: string, over: Partial<PartnerListing>): PartnerListing => ({
  id, companyName: 'Om Auto Parts', status: 'submitted', rev: 3, title: 'LED fog lamp pair', brand: 'Hella', partNumber: 'HL-2291',
  costPaise: 180000, gstPct: 18, availability: 'in', imageCount: 3, submittedAt: ago(9), productId: null, editedSinceLive: false,
  supplier: { id: 'pa2', companyName: 'Om Auto Parts', status: 'approved', city: 'Chennai', phone: '9800000202' },
  description: 'Pair of 55W LED fog lamps with wiring kit.', fits: 'Toyota Hilux 2021 on', categoryHint: 'Lighting',
  specs: [{ label: 'Power', value: '55 W' }, { label: 'Warranty', value: '12 months' }],
  images: [{ index: 0, contentType: 'image/jpeg' }, { index: 1, contentType: 'image/jpeg' }, { index: 2, contentType: 'image/jpeg' }],
  inventory: {
    sku: 'OM-HL-2291', barcode: '', hsnCode: '8512', mrpPaise: 399900, warrantyMonths: 12, warrantyNote: '', weightGrams: 1400,
    lengthMm: 220, widthMm: 160, heightMm: 120, fitment: [{ make: 'Toyota', model: 'Hilux', yearFrom: 2021, yearTo: null }], variants: [],
  },
  dispatchDays: 2, reviewNote: '', reviewedByName: '', drivesStock: false, product: null,
  duplicates: [{ id: 'p4', name: 'Hella LED fog lamp kit', slug: 'hella-led-fog-lamp-kit', sku: 'HL-2291', price: 3199, stock: 'in', isActive: true, productType: 'simple', image: '' }],
  pricing: { costPaise: 180000, gstPct: 18, rule: { targetBp: 3000, floorBp: 1000, source: 'default' }, suggestedPrice: 3035 },
  stock: { tracked: true, qty: 14, lowAt: 5, state: 'ok' },
  recentMoves: [{ id: 'm1', listingId: id, variantId: null, title: 'LED fog lamp pair', variantName: '', reason: 'received', delta: 10, qtyAfter: 14, note: '', at: ago(40) }],
  ...over,
});

const listings: PartnerListing[] = [
  listing('pl1', {}),
  listing('pl2', {
    title: 'Roof rack — aluminium', brand: 'Rhino', partNumber: 'RR-88', status: 'live', costPaise: 920000, productId: 'p9', availability: 'low',
    product: { id: 'p9', name: 'Rhino aluminium roof rack', slug: 'rhino-roof-rack', sku: 'RR-88', price: 14990, stock: 'low', isActive: true, productType: 'simple', image: '' },
    pricing: { costPaise: 920000, gstPct: 18, rule: { targetBp: 3000, floorBp: 1000, source: 'default' }, suggestedPrice: 15509, currentPrice: 14990, currentMarginBp: 2758, currentBelowFloor: false, currentBelowCost: false },
    stock: { tracked: true, qty: 3, lowAt: 5, state: 'low' },
  }),
];

type DemoReview = PriceReview & { floorPrice: number; costPrice: number };
const reviews: DemoReview[] = [
  {
    id: 'pr1', status: 'pending', listingId: 'pl2', productId: 'p9', productName: 'Rhino aluminium roof rack', productSlug: 'rhino-roof-rack',
    listingTitle: 'Roof rack — aluminium', companyName: 'Om Auto Parts', oldCostPaise: 920000, newCostPaise: 980000, gstPct: 18,
    priceAtRaise: 14990, currentPrice: 14990, suggestedPrice: 16520, marginBp: 3000, currentMarginBp: 2286, currentBelowFloor: false, currentBelowCost: false,
    floorBp: 1000, decidedPrice: null, decidedByName: '', decidedAt: null, note: '', createdAt: ago(6), floorPrice: 12850, costPrice: 11564,
  },
  {
    id: 'pr2', status: 'applied', listingId: 'pl2', productId: 'p9', productName: 'Rhino aluminium roof rack', productSlug: 'rhino-roof-rack',
    listingTitle: 'Roof rack — aluminium', companyName: 'Om Auto Parts', oldCostPaise: 880000, newCostPaise: 920000, gstPct: 18,
    priceAtRaise: 14500, currentPrice: 14990, suggestedPrice: 15509, marginBp: 3000, floorBp: 1000,
    decidedPrice: 14990, decidedByName: 'Demo Staff', decidedAt: ago(700), note: '', createdAt: ago(720), floorPrice: 12063, costPrice: 10856,
  },
];

/**
 * The demo server's fixed answers for the one demo listing waiting for review
 * (₹1,800 + 18% GST): canned prices, never worked out — below ₹2,124 is under
 * the supplier's price, below ₹2,360 is under the 10% floor.
 */
const DEMO = { cost: 2124, floor: 2360, suggested: 3035 };
const demoCategories: WebsiteCategory[] = [
  { id: 'c1', name: 'Lighting' }, { id: 'c2', name: 'Roof racks' }, { id: 'c3', name: 'Wipers' }, { id: 'c4', name: 'Car care' },
];
function demoPriceCheck(price: number, o: PriceOverride) {
  if (price < DEMO.cost) throw new ApiError(`₹${price} is below what the supplier charges us. Pick a higher price (suggested ₹${DEMO.suggested}).`, 422, 'BELOW_COST');
  const belowFloor = price < DEMO.floor;
  if (belowFloor && !(o.override === true && (o.overrideReason ?? '').trim().length >= 5)) {
    throw new ApiError(`₹${price} gives a margin below the 10.0% floor. Tick "sell below floor" and give a reason, or raise the price.`, 422, 'BELOW_FLOOR');
  }
  return belowFloor;
}
/** Percent as typed → basis points, the server's own rule (marginRules.toBp). */
function demoBp(v: string, what: string): number {
  const t = String(v ?? '').trim();
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(t)) throw new ApiError(`${what}: enter a percent from 0 to 90, e.g. 30 or 27.5.`, 400);
  const [whole, frac = ''] = t.split('.');
  const bp = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  if (bp > 9000) throw new ApiError(`${what}: at most 90%.`, 400);
  return bp;
}

const rules: MarginRules = {
  builtIn: { targetBp: 3000, floorBp: 1000 },
  default: { key: 'default', categoryId: null, categoryName: 'Default', targetBp: 3000, floorBp: 1000, updatedByName: 'Admin', updatedAt: ago(900) },
  categories: [{ key: 'c1', categoryId: 'c1', categoryName: 'Lighting', targetBp: 3500, floorBp: 1500, updatedByName: 'Demo Staff', updatedAt: ago(200) }],
};

const one = <T extends { id: string }>(rows: T[], id: string, what: string): T => {
  const r = rows.find((x) => x.id === id);
  if (!r) throw new ApiError(`That ${what} was not found.`, 404);
  return r;
};
const publicReview = ({ floorPrice: _f, costPrice: _c, ...r }: DemoReview): PriceReview => ({ ...r });

export function createMockPartnersApi(): PartnersApi {
  const pendingAccounts = () => accounts.filter((a) => a.status === 'in_review').length;
  const pendingListings = () => listings.filter((l) => l.status === 'submitted').length;
  const pendingReviews = () => reviews.filter((r) => r.status === 'pending').length;
  return {
    async counts() {
      await wait(100);
      const c = { accounts: pendingAccounts(), listings: pendingListings(), priceReviews: pendingReviews() };
      return { ...c, total: c.accounts + c.listings + c.priceReviews };
    },
    async accounts(status) { await wait(); return { items: accounts.filter((a) => a.status === status).map((a) => ({ ...a })), nextCursor: null }; },
    async account(id) { await wait(); return { ...one(accounts, id, 'supplier') }; },
    async approveAccount(id, body) {
      await wait();
      const a = one(accounts, id, 'supplier');
      if (a.status !== 'in_review') throw new ApiError(`This supplier is already "${a.status}" — refresh to see the latest.`, 409);
      a.status = 'approved'; a.reviewedAt = now(); a.reviewedByName = 'Demo Staff';
      a.supplierId = body.mode === 'link' ? body.supplierId : 's-new';
      a.linkedSupplier = { id: a.supplierId, name: body.mode === 'link' ? (a.possibleSuppliers.find((s) => s.id === body.supplierId)?.name ?? a.companyName) : a.companyName, bankChangedAt: null };
      return { account: { ...a }, bankChanged: body.mode === 'link' && body.copyBank };
    },
    async setAccountRoles(id, roles) {
      await wait();
      if (!roles.warehouse && !roles.buyer) throw new ApiError('Keep at least one switched on.', 400);
      const a = one(accounts, id, 'supplier');
      a.roles = { ...roles };
      return { ...a };
    },
    async accountAction(id, action, note) {
      await wait();
      const a = one(accounts, id, 'supplier');
      const next = { 'request-changes': 'changes_requested', reject: 'rejected', suspend: 'suspended', unsuspend: 'approved' } as const;
      if (action !== 'unsuspend' && note.trim().length < 3) throw new ApiError('Please say why, in a few words.', 400);
      a.status = next[action]; a.reviewNote = note.trim(); a.reviewedAt = now(); a.reviewedByName = 'Demo Staff';
      return { ...a };
    },
    async createLogin(body) {
      await wait();
      if (accounts.some((a) => a.email.toLowerCase() === body.email.trim().toLowerCase())) {
        throw new ApiError(`${body.email.trim()} already has an app login. Use "Reset password" on it instead.`, 409, 'EMAIL_TAKEN');
      }
      const a = account(`pa${accounts.length + 1}`, {
        ...body, status: 'approved', supplierId: body.supplierId ?? 's-new', submittedAt: null, reviewedAt: now(), reviewedByName: 'Demo Staff', createdByStaffName: 'Demo Staff', mustChangePassword: true,
        address: '', gstin: '', pan: '', documents: { gstCertificate: null, cancelledCheque: null }, possibleSuppliers: [],
        bank: { accountName: '', accountNumber: '', accountLast4: '', ifsc: '', upiId: '' },
      });
      accounts.push(a);
      return { account: { id: a.id, companyName: a.companyName, phone: a.phone }, credentials: { email: a.email, temporaryPassword: 'demo' } };
    },
    async resetLogin(id) {
      await wait();
      const a = one(accounts, id, 'supplier');
      a.mustChangePassword = true;
      return { account: { id: a.id, companyName: a.companyName, phone: a.phone }, credentials: { email: a.email, temporaryPassword: 'demo' } };
    },
    async document() { await wait(); throw new ApiError('Demo mode has no papers to open.', 400); },
    async stockMoves(id, after) {
      await wait();
      const moves = Array.from({ length: 12 }, (_, i) => ({ ...one(listings, id, 'product').recentMoves[0], id: `mv${i}`, reason: i % 3 ? 'sold' : 'received', delta: i % 3 ? -1 : 10, at: ago(40 + i * 24) }));
      const from = Number(after ?? 0);
      return { items: moves.slice(from, from + 10), nextCursor: from + 10 < moves.length ? String(from + 10) : null };
    },
    async listings(status) { await wait(); return { items: listings.filter((l) => l.status === status).map((l) => ({ ...l })), nextCursor: null }; },
    async listing(id) { await wait(); return { ...one(listings, id, 'product') }; },
    async listingAction(id, action, note) {
      await wait();
      const l = one(listings, id, 'product');
      if (l.status !== 'submitted') throw new ApiError(`This product is already "${l.status}" — refresh to see the latest.`, 409);
      if (note.trim().length < 3) throw new ApiError('Please say why, in a few words.', 400);
      l.status = action === 'reject' ? 'rejected' : 'changes_requested'; l.reviewNote = note.trim(); l.reviewedByName = 'Demo Staff';
    },
    async stock(state) {
      await wait();
      const rows: PartnerStockRow[] = listings.filter((l) => l.stock.tracked && (!state || l.stock.state === state)).map((l) => ({
        id: l.id, companyName: l.companyName, status: l.status, title: l.title, brand: l.brand, sku: l.partNumber, partNumber: l.partNumber,
        costPaise: l.costPaise, variants: [], stock: l.stock, productId: l.productId, updatedAt: ago(40),
      }));
      return { items: rows, nextCursor: null };
    },
    async priceReviews(status) { await wait(); return { items: reviews.filter((r) => r.status === status).map(publicReview), nextCursor: null }; },
    async applyPrice(id, body) {
      await wait();
      const r = one(reviews, id, 'price review');
      if (r.status !== 'pending') throw new ApiError(`This price review is already "${r.status}" — refresh to see the latest.`, 409);
      if (body.price < r.costPrice) throw new ApiError(`₹${body.price} is below what the supplier charges us. Pick a higher price (suggested ₹${r.suggestedPrice}).`, 422, 'BELOW_COST');
      if (body.price < r.floorPrice && !(body.override === true && (body.overrideReason ?? '').trim().length >= 5)) {
        throw new ApiError(`₹${body.price} gives a margin below the 10.0% floor. Tick "sell below floor" and give a reason, or raise the price.`, 422, 'BELOW_FLOOR');
      }
      r.status = 'applied'; r.decidedPrice = body.price; r.currentPrice = body.price; r.decidedByName = 'Demo Staff'; r.decidedAt = now();
      r.note = body.override ? `Below floor: ${body.overrideReason}` : '';
      return publicReview(r);
    },
    async keepPrice(id) {
      await wait();
      const r = one(reviews, id, 'price review');
      if (r.status !== 'pending') throw new ApiError(`This price review is already "${r.status}" — refresh to see the latest.`, 409);
      r.status = 'kept'; r.decidedPrice = r.currentPrice; r.decidedByName = 'Demo Staff'; r.decidedAt = now();
      return publicReview(r);
    },
    async marginRules() { await wait(); return { ...rules, categories: [...rules.categories] }; },
    async quoteListing(id, body) {
      await wait(150);
      const l = one(listings, id, 'product');
      const p = body.price;
      // Canned figures for the demo listing; nothing is calculated.
      return {
        ...l.pricing,
        ...(p ? { currentPrice: p, currentBelowCost: p < DEMO.cost, currentBelowFloor: p < DEMO.floor } : {}),
      };
    },
    async approveNew(id, body) {
      await wait(500);
      const l = one(listings, id, 'product');
      if (l.status === 'live' && l.product) return { listing: { ...l }, product: l.product, created: false };
      if (l.status !== 'submitted') throw new ApiError(`This listing is now "${l.status.replace('_', ' ')}" — refresh to see the latest.`, 409);
      if (body.rev !== l.rev) throw new ApiError('The supplier changed this listing while you were reviewing it. Refresh to see their latest version.', 409, 'LISTING_CHANGED');
      if (body.product.name.trim().length < 3) throw new ApiError('Product name: at least 3 characters.', 400);
      if (body.product.description.trim().length < 10) throw new ApiError('Description: at least 10 characters.', 400);
      if (!body.product.categories.length) throw new ApiError('Pick at least one category.', 400);
      if (!Number.isInteger(body.price) || body.price < 1) throw new ApiError('Enter the selling price in whole rupees.', 400);
      const belowFloor = demoPriceCheck(body.price, body);
      l.status = 'live'; l.productId = 'p-new'; l.reviewedByName = 'Demo Staff'; l.drivesStock = body.drivesStock;
      l.reviewNote = belowFloor ? `Sold below floor: ${(body.overrideReason ?? '').trim()}` : '';
      l.product = { id: 'p-new', name: body.product.name.trim(), slug: 'demo-product', sku: body.product.sku.trim(), price: body.price, stock: l.availability, isActive: !body.keepHidden, productType: 'simple', image: '' };
      l.pricing = { ...l.pricing, currentPrice: body.price };
      return { listing: { ...l }, product: l.product, created: true };
    },
    async approveLink(id, body) {
      await wait(500);
      const l = one(listings, id, 'product');
      if (l.status === 'live' && l.product) {
        if (l.product.id !== body.productId) throw new ApiError('This listing is already live on a different product.', 409);
        return { listing: { ...l }, product: l.product, created: false };
      }
      if (l.status !== 'submitted') throw new ApiError(`This listing is now "${l.status.replace('_', ' ')}" — refresh to see the latest.`, 409);
      if (body.rev !== l.rev) throw new ApiError('The supplier changed this listing while you were reviewing it. Refresh to see their latest version.', 409, 'LISTING_CHANGED');
      const card = l.duplicates.find((d) => d.id === body.productId) ?? { id: body.productId, name: 'Demo website product', slug: 'demo', sku: '', price: 3199, stock: 'in', isActive: true, productType: 'simple', image: '' };
      // The price customers pay afterwards is checked even when it is not changed.
      const price = body.setPrice ? Number(body.price) : card.price;
      const belowFloor = demoPriceCheck(price, body);
      l.status = 'live'; l.productId = card.id; l.reviewedByName = 'Demo Staff'; l.drivesStock = true;
      l.reviewNote = belowFloor ? `Sold below floor: ${(body.overrideReason ?? '').trim()}` : '';
      l.product = { ...card, price };
      l.pricing = { ...l.pricing, currentPrice: price };
      return { listing: { ...l }, product: l.product, created: false };
    },
    async setMarginRule(body) {
      await wait();
      const targetBp = demoBp(body.targetPct, 'Target margin');
      const floorBp = demoBp(body.floorPct, 'Lowest allowed margin');
      if (floorBp > targetBp) throw new ApiError('The lowest allowed margin cannot be above the target margin.', 400);
      const stamp = { targetBp, floorBp, updatedByName: 'Demo Staff', updatedAt: now() };
      if (!body.categoryId) {
        rules.default = { key: 'default', categoryId: null, categoryName: '', ...stamp };
      } else {
        const cat = demoCategories.find((c) => c.id === body.categoryId);
        if (!cat) throw new ApiError('That category was not found.', 404);
        const row: MarginRuleRow = { key: cat.id, categoryId: cat.id, categoryName: cat.name, ...stamp };
        rules.categories = [...rules.categories.filter((c) => c.categoryId !== cat.id), row];
      }
      return { ...rules, categories: [...rules.categories] };
    },
    async deleteMarginRule(categoryId) {
      await wait();
      rules.categories = rules.categories.filter((c) => c.categoryId !== categoryId);
      return { ...rules, categories: [...rules.categories] };
    },
    listingImageUrl: () => '',
    async categories() { await wait(100); return demoCategories.map((c) => ({ ...c })); },
  };
}
