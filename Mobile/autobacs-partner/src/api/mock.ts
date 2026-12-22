/**
 * DEV-ONLY in-memory stand-in for the supplier API, so screens can be built
 * and reviewed before /api/v1/partner exists. Enabled by EXPO_PUBLIC_PARTNER_MOCK=1
 * in a development build only (see ./index.ts) — a release build can never use it.
 *
 * Mirrors the real contract (partner-supplier-api.md): sign-up returns a token
 * with status email_unverified; verify/resend are signed-in calls; reset signs
 * in. Email code is always 123456. Statuses move only by the same actions the real
 * API allows; `mockAdmin` stands in for procurement so every screen state can
 * be reached.
 */
import { ApiError, loadToken } from './client';
import { godownLabel, MAIN, serialKey, withMain } from '../features/godowns';
import type { AccountStatus, Enquiry, Expense, ExpenseCategory, Godown, GodownStock, LabelProblem, Listing, SerialUnit, ListingInput, PartnerApi, StockMove, StockReport, StockReportRow, StockTake, StockTakeReport, SupplierAccount } from './types';

const CODE = '123456';
const wait = (ms = 350) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString();
let seq = 100;
const nextId = () => `mock${(seq++).toString(36)}`;

type Row = SupplierAccount & { password: string };

const accounts = new Map<string, Row>();
const listings = new Map<string, Listing>();
const enquiries = new Map<string, Enquiry>();
let current: string | null = null; // email of the signed-in account
let updatesSeenAt: string | null = null;
const stockMoves: StockMove[] = [];
const takes: StockTake[] = [];
/** Which stock take a count belongs to (move id → take id). */
const takeOf = new Map<string, string>();
// Godowns (main first) and the units at the OTHER godowns per listing; serials by key.
const godowns: Godown[] = [
  { id: MAIN, name: 'Main godown', main: true, active: true },
  { id: 'g-kakkanad', name: 'Kakkanad store', main: false, active: true },
];
const otherRows = new Map<string, GodownStock[]>();
const serials = new Map<string, SerialUnit>();
// Private expenses ledger (mock): a few lines across recent months.
const expenses: Expense[] = (() => {
  const t = new Date(Date.now() + 330 * 60000);
  const day = (back: number, d: number) => {
    const x = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - back, d));
    return x.toISOString().slice(0, 10);
  };
  const rows: [number, number, ExpenseCategory, number, string][] = [
    [0, 1, 'rent', 2500000, 'Shop rent'], [0, 1, 'salaries', 4200000, ''], [0, 1, 'transport', 85000, 'Courier to Kochi'],
    [1, 1, 'rent', 2500000, 'Shop rent'], [1, 5, 'purchase', 12000000, 'Bosch stock'], [1, 1, 'utilities', 320000, ''],
    [2, 1, 'rent', 2500000, 'Shop rent'], [2, 1, 'salaries', 4000000, ''], [3, 1, 'rent', 2500000, ''], [4, 1, 'tax', 1800000, 'GST filing'],
  ];
  return rows.map(([back, d, category, amountPaise, note], i) => ({
    id: `exp${i}`, day: day(back, d), category, amountPaise, method: 'upi' as const, paidTo: '', note, createdAt: new Date().toISOString(),
  }));
})();

const NO_INVENTORY = {
  sku: '', barcode: '', hsnCode: '', mrpPaise: null, warrantyMonths: null, warrantyNote: '', weightGrams: null,
  dimensionsMm: { length: null, width: null, height: null }, fitment: [], variants: [],
  stock: { tracked: false, qty: 0, lowAt: 0, state: 'untracked' as const },
  serialTracked: false, godownStock: [] as GodownStock[],
};

/** ListingInput's inventory fields → the stored view shape (keeps variant stock by id). */
/** Same rule as the server: one product (or variant) per barcode, per supplier. */
function checkBarcodes(input: Partial<ListingInput>, exceptId: string | null) {
  const codes = [input.barcode, ...(input.variants ?? []).map((v) => v.barcode)].filter((c): c is string => !!c).map((c) => c.toLowerCase());
  if (new Set(codes).size < codes.length) fail('A barcode is used twice on this product. Each size/colour needs its own.', 409, 'BARCODE_TAKEN');
  for (const l of listings.values()) {
    if (l.id === exceptId || l.status === 'withdrawn') continue;
    const theirs = [l.barcode, ...l.variants.map((v) => v.barcode)].filter(Boolean).map((c) => c.toLowerCase());
    const c = codes.find((x) => theirs.includes(x));
    if (c) fail(`You already use barcode ${c.toUpperCase()} on "${l.title}". Each product needs its own barcode.`, 409, 'BARCODE_TAKEN');
  }
}

function applyInventory(l: Listing, input: Partial<ListingInput>) {
  const { lengthMm, widthMm, heightMm, lowStockAt, variants, openingQty: _o, ...rest } = input;
  Object.assign(l, rest);
  if (lengthMm !== undefined || widthMm !== undefined || heightMm !== undefined) {
    l.dimensionsMm = { length: lengthMm ?? null, width: widthMm ?? null, height: heightMm ?? null };
  }
  if (variants) {
    const old = new Map(l.variants.map((v) => [v.id, v]));
    l.variants = variants.map((v) => ({ id: v.id ?? nextId(), name: v.name, sku: v.sku, barcode: v.barcode ?? old.get(v.id ?? '')?.barcode ?? '', costPaise: v.costPaise, qty: old.get(v.id ?? '')?.qty ?? 0 }));
  }
  if (lowStockAt !== undefined) l.stock = { ...l.stock, lowAt: lowStockAt };
  restock(l, l.stock.qty);
}

const withMainQty = (unit: number, rows: GodownStock[], vid: string | null) => unit - rows.filter((r) => r.variantId === vid).reduce((n, r) => n + r.qty, 0);

function restock(l: Listing, plainQty: number) {
  const qty = l.variants.length ? l.variants.reduce((n, v) => n + v.qty, 0) : plainQty;
  const { tracked, lowAt } = l.stock;
  l.stock = { tracked, qty, lowAt, state: !tracked ? 'untracked' : qty <= 0 ? 'out' : lowAt > 0 && qty <= lowAt ? 'low' : 'ok' };
}

function seed() {
  const email = 'demo@partner.test';
  accounts.set(email, {
    id: 'acct-demo', email, emailVerified: true, password: 'demo1234',
    companyName: 'Kerala Auto Parts', contactName: 'Anu Joseph', phone: '9876543210', city: 'Kochi',
    address: '12 MG Road, Ernakulam, Kochi 682011', gstin: '27AAPFU0939F1ZV', pan: 'AAPFU0939F',
    hasGstCertificate: true, hasCancelledCheque: true,
    bank: { accountName: 'Kerala Auto Parts', accountLast4: '9012', ifsc: 'HDFC0001234', upiId: '' },
    status: 'approved', reviewNote: '', submittedAt: now(), roles: { warehouse: true, buyer: true },
  });
  // A Carkart buyer only (no stock of their own): Home + Updates, no warehouse tabs.
  accounts.set('buyer@partner.test', {
    id: 'acct-buyer', email: 'buyer@partner.test', emailVerified: true, password: 'demo1234',
    companyName: 'Autobacs Kakkanad', contactName: 'Nevin Thomas', phone: '9000000001', city: 'Kochi', address: '', gstin: '', pan: '',
    hasGstCertificate: false, hasCancelledCheque: false, bank: { accountName: '', accountLast4: '', ifsc: '', upiId: '' },
    status: 'approved', reviewNote: '', submittedAt: now(), roles: { warehouse: false, buyer: true },
  });
  // A login procurement just made: signs in with the temporary password, then must set their own.
  accounts.set('new@partner.test', {
    id: 'acct-new', email: 'new@partner.test', emailVerified: true, password: 'Temp2345ab', mustChangePassword: true,
    companyName: 'Sharma Auto Parts', contactName: 'Ravi Sharma', phone: '9123456780', city: 'Kochi', address: '', gstin: '', pan: '',
    hasGstCertificate: false, hasCancelledCheque: false, bank: { accountName: '', accountLast4: '', ifsc: '', upiId: '' },
    status: 'approved', reviewNote: '', submittedAt: null,
  });
  const base: Omit<Listing, 'id' | 'status' | 'title' | 'fits' | 'costPaise' | 'gstPct' | 'availability'> = { ...NO_INVENTORY, brand: '', partNumber: '', description: '', categoryHint: '', specs: [], images: [], availabilityAt: now(), dispatchDays: 2, reviewNote: '', submittedAt: null, liveAt: null, updatedAt: now(), rev: 1 };
  const demo: Listing[] = [
    {
      ...base, id: nextId(), status: 'live', title: 'LED headlamp bulb H4, 6000K (pair)', brand: 'Osram', partNumber: 'H4-LED-6K', fits: 'Swift 2018+, Baleno, Dzire', categoryHint: 'Lighting', costPaise: 180000, gstPct: 18, availability: 'in', liveAt: now(), specs: [{ label: 'Colour', value: '6000K white' }],
      sku: 'OS-H4-6K', barcode: '4062172215202', hsnCode: '8539', mrpPaise: 349900, warrantyMonths: 12, warrantyNote: 'Replacement against defects', weightGrams: 240,
      dimensionsMm: { length: 140, width: 90, height: 60 }, fitment: [{ make: 'Maruti', model: 'Swift', yearFrom: 2018, yearTo: null }, { make: 'Maruti', model: 'Baleno', yearFrom: null, yearTo: null }],
      stock: { tracked: true, qty: 3, lowAt: 5, state: 'low' },
    },
    {
      ...base, id: nextId(), status: 'draft', title: 'Wiper blade, frameless', brand: 'Bosch', fits: 'Most cars', costPaise: 45000, gstPct: 18, availability: 'in', sku: 'BO-WB',
      variants: [{ id: 'v-16', name: '16 inch', sku: 'BO-WB-16', barcode: '', costPaise: 42000, qty: 8 }, { id: 'v-22', name: '22 inch', sku: 'BO-WB-22', barcode: '', costPaise: null, qty: 0 }],
      stock: { tracked: true, qty: 8, lowAt: 4, state: 'ok' },
    },
    { ...base, id: nextId(), status: 'submitted', title: '3D floor mats, black', brand: 'Autofurnish', fits: 'Creta 2020+', categoryHint: 'Interior', costPaise: 245050, gstPct: 28, availability: 'low', submittedAt: now() },
    { ...base, id: nextId(), status: 'changes_requested', title: 'Ceramic brake pads, front', brand: 'Brembo', partNumber: 'P 30 056', fits: 'City 2017–2022', categoryHint: 'Brakes', costPaise: 320000, gstPct: 28, availability: 'in', reviewNote: 'Please add a clear photo of the box with the part number.' },
    { ...base, id: nextId(), status: 'draft', title: 'Roof rail cross bars', fits: 'XUV700', costPaise: 520000, gstPct: 18, availability: 'out' },
    { ...base, id: nextId(), status: 'rejected', title: 'Universal seat covers', fits: 'All cars', costPaise: 99900, gstPct: 12, availability: 'in', reviewNote: 'We already stock this exact item from another supplier.' },
  ];
  for (let i = 0; i < 18; i++) {
    demo.push({ ...base, id: nextId(), status: 'live', title: `Wiper blade set ${14 + i}"`, brand: 'Bosch', fits: 'Most hatchbacks', categoryHint: 'Exterior', costPaise: 35000 + i * 1250, gstPct: 18, availability: (['in', 'low', 'out'] as const)[i % 3], liveAt: now() });
  }
  demo.splice(2, 0, {
    ...base, id: nextId(), status: 'live', title: 'Dash cam 4K, front + rear', brand: '70mai', fits: 'All cars', categoryHint: 'Electronics', costPaise: 650000, gstPct: 18, availability: 'in', liveAt: now(),
    sku: '70-A810', warrantyMonths: 12, serialTracked: true, stock: { tracked: true, qty: 2, lowAt: 1, state: 'ok' },
  });
  demo.forEach((l, i) => listings.set(l.id, { ...l, updatedAt: new Date(Date.now() - i * 3600_000).toISOString() }));
  const cam = demo[2];
  ['70A810-0001', '70A810-0002'].forEach((serial, i) => serials.set(serialKey(serial), {
    id: `ser${i}`, serial, status: 'in_stock', listingId: cam.id, title: cam.title, variantId: null, variantName: '',
    godownId: MAIN, godownName: 'Main godown', receivedAt: now(), soldAt: null,
  }));
  for (const l of listings.values()) l.godownStock = withMain(l, []);
}
seed();

function seedEnquiries() {
  const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
  const item = (id: string, name: string, qty: number, extra: Partial<Enquiry['items'][number]> = {}) => ({
    id, name, qty, unit: 'pcs', brand: '', partNo: '', fitment: '', note: '', image: '', targetPaise: null, ...extra,
  });
  const base = { deliverTo: 'Autobacs warehouse, Kochi', notes: '', contactName: 'Anu (procurement)', closedAt: null, repliedAt: null, reply: { note: '', quotes: [] } };
  const list: Enquiry[] = [
    { ...base, id: 'enq1', ref: 'ENQ-2611-014', state: 'waiting', createdAt: ago(2), neededBy: ago(-48), itemCount: 2, firstItems: [], notes: 'Customer is waiting — please reply today.', items: [item('i1', 'Brake pads, front', 2, { brand: 'Brembo', partNo: 'P 30 056', fitment: 'Honda City 2017–2022', unit: 'sets', targetPaise: 280000 }), item('i2', 'Wiper blade 22"', 4, { brand: 'Bosch' })] },
    { ...base, id: 'enq2', ref: 'ENQ-2611-009', state: 'replied', createdAt: ago(30), neededBy: null, itemCount: 1, firstItems: [], repliedAt: ago(28), items: [item('i3', 'H4 LED bulb pair', 10, { fitment: 'Swift 2018+' })], reply: { note: 'Ready stock', quotes: [{ itemId: 'i3', unitPaise: 175000, gstRate: 18, gstIncluded: false, available: 'yes', dispatchDays: 1, note: '' }] } },
    { ...base, id: 'enq3', ref: 'ENQ-2610-120', state: 'closed', createdAt: ago(400), neededBy: null, itemCount: 1, firstItems: [], closedAt: ago(300), items: [item('i4', 'Roof rails', 1)] },
  ];
  for (const e of list) enquiries.set(e.id, { ...e, firstItems: e.items.slice(0, 3).map((i) => ({ name: i.name, qty: i.qty, unit: i.unit })) });
}
seedEnquiries();

const view = ({ password: _pw, ...a }: Row): SupplierAccount => ({ ...a });
const fail = (msg: string, status = 400, code?: string): never => {
  throw new ApiError(msg, status, code);
};
/** After an app reload the in-memory session is gone; resume from the stored mock token. */
async function resume() {
  if (current) return;
  const t = await loadToken();
  const a = [...accounts.values()].find((x) => t === `mock-${x.id}`);
  if (a) current = a.email;
}
function me(): Row {
  const a = current ? accounts.get(current) : undefined;
  if (!a) fail('Please sign in again', 401);
  return a!;
}
function own(id: string): Listing {
  const l = listings.get(id);
  if (!l) fail('Product not found', 404);
  return l!;
}
const EDITABLE: Listing['status'][] = ['draft', 'changes_requested', 'live', 'withdrawn', 'rejected'];

export const mockApi: PartnerApi = {
  async signUp(input) {
    await wait();
    const email = input.email.trim().toLowerCase();
    if (accounts.has(email)) fail('An account with this email already exists. Sign in instead.', 409, 'EMAIL_TAKEN');
    accounts.set(email, {
      id: nextId(), email, emailVerified: false, password: input.password, companyName: input.companyName,
      contactName: input.contactName, phone: input.phone, city: '', address: '', gstin: '', pan: '',
      hasGstCertificate: false, hasCancelledCheque: false, bank: { accountName: '', accountLast4: '', ifsc: '', upiId: '' },
      status: 'email_unverified', reviewNote: '', submittedAt: null,
    });
    const a = accounts.get(email)!;
    current = email;
    return { token: `mock-${a.id}`, account: view(a) };
  },
  async verifyEmail(code) {
    await wait();
    await resume();
    const a = me();
    if (code !== CODE) fail('That code is not right. Check the latest email from us.', 400, 'INVALID_CODE');
    a.emailVerified = true;
    if (a.status === 'email_unverified') a.status = 'draft';
    return view(a);
  },
  async resendCode() {
    await wait();
  },
  async signIn(email, password) {
    await wait();
    const a = accounts.get(email.trim().toLowerCase());
    if (!a || a.password !== password) fail('Email or password is wrong', 401, 'INVALID_LOGIN');
    current = a!.email;
    return { token: `mock-${a!.id}`, account: view(a!) };
  },
  async forgotPassword() {
    await wait();
  },
  async resetPassword(email, code, password) {
    await wait();
    const a = accounts.get(email.trim().toLowerCase());
    if (!a || code !== CODE) fail('That code is not right or has expired', 400, 'INVALID_CODE');
    a!.password = password;
    a!.emailVerified = true;
    if (a!.status === 'email_unverified') a!.status = 'draft';
    current = a!.email;
    return { token: `mock-${a!.id}`, account: view(a!) };
  },
  async changePassword(currentPassword, newPassword) {
    await wait();
    const a = me();
    if (a.password !== currentPassword) fail('Your current password is not right.', 400, 'WRONG_PASSWORD');
    if (newPassword === currentPassword) fail('Choose a new password, different from the one you were given.', 400, 'SAME_PASSWORD');
    a.password = newPassword;
    a.mustChangePassword = false;
    return { token: `mock-${a.id}-2`, account: view(a) };
  },
  async signOutEverywhere() {
    await wait();
    current = null;
  },

  async me() {
    await wait(150);
    await resume();
    return view(me());
  },
  async updateMe(input) {
    await wait();
    const a = me();
    if (!['draft', 'changes_requested'].includes(a.status)) fail('Your details are with procurement and cannot change right now', 409, 'PROFILE_LOCKED');
    const { bank, ...rest } = input;
    Object.assign(a, rest, {
      bank: { accountName: bank.accountName, ifsc: bank.ifsc, upiId: bank.upiId, accountLast4: bank.accountNumber ? bank.accountNumber.slice(-4) : a.bank.accountLast4 },
    });
    return view(a);
  },
  async uploadDocument(kind) {
    await wait(700);
    const a = me();
    if (kind === 'gstCertificate') a.hasGstCertificate = true;
    else a.hasCancelledCheque = true;
    return view(a);
  },
  async submitForReview() {
    await wait();
    const a = me();
    if (!a.hasGstCertificate || !a.hasCancelledCheque) throw new ApiError('Some details are missing.', 400, 'INCOMPLETE', { missing: ['documents'] });
    a.status = 'in_review';
    a.submittedAt = now();
    a.reviewNote = '';
    return view(a);
  },

  async listListings({ status, cursor, limit = 20, q, stock }) {
    await wait();
    await resume();
    me();
    const needle = (q ?? '').trim().toLowerCase();
    const all = [...listings.values()]
      .filter((l) => !status || l.status === status)
      .filter((l) => !needle || [l.title, l.sku, l.brand, l.partNumber, l.barcode, ...l.variants.map((v) => v.sku)].some((x) => x.toLowerCase().includes(needle)))
      .filter((l) => !stock || (stock === 'untracked' ? !l.stock.tracked : l.stock.state === stock))
      .sort((x, y) => (y.updatedAt ?? '').localeCompare(x.updatedAt ?? '') || y.id.localeCompare(x.id));
    const start = cursor ? all.findIndex((l) => l.id === cursor) + 1 : 0;
    const items = all.slice(start, start + limit);
    return { items, nextCursor: start + limit < all.length ? items[items.length - 1].id : null };
  },
  async getListing(id) {
    await wait(200);
    return { ...own(id) };
  },
  async createListing(input) {
    await wait();
    if (me().status !== 'approved') fail('Your account cannot do this yet', 403, 'SUPPLIER_STATUS');
    checkBarcodes(input, null);
    const l = { ...NO_INVENTORY, title: input.title, id: nextId(), status: 'draft', rev: 1, images: [], reviewNote: '', submittedAt: null, liveAt: null, availabilityAt: now(), updatedAt: now() } as unknown as Listing;
    applyInventory(l, input);
    if (input.openingQty != null) {
      l.stock = { ...l.stock, tracked: true };
      restock(l, input.openingQty);
      stockMoves.unshift({ id: nextId(), listingId: l.id, variantId: null, title: l.title, variantName: '', reason: 'opening', delta: input.openingQty, qtyAfter: input.openingQty, note: '', at: now(), godownId: MAIN, toGodownId: null, qty: input.openingQty, serials: [] });
      l.godownStock = withMain(l, []);
    }
    listings.set(l.id, l);
    return { ...l };
  },
  async updateListing(id, rev, input) {
    await wait();
    const l = own(id);
    if (l.rev !== rev) throw new ApiError('This product changed on another device. Reload it and try again.', 409, 'STALE', { rev: l.rev });
    if (!EDITABLE.includes(l.status)) fail('This product is with procurement. Withdraw it to make changes.', 409, 'LISTING_LOCKED');
    checkBarcodes({ ...input, barcode: input.barcode ?? l.barcode, variants: input.variants ?? l.variants }, l.id);
    applyInventory(l, input);
    Object.assign(l, { rev: l.rev + 1, updatedAt: now(), status: l.status === 'rejected' ? 'draft' : l.status });
    return { ...l };
  },
  async uploadListingPhoto(id, file) {
    await wait(600);
    const l = own(id);
    if (l.images.length >= 6) fail('Up to 6 photos per product', 400, 'TOO_MANY_PHOTOS');
    l.images = [...l.images, { key: `supplier-portal/listings/mock/${id}/photo-${nextId()}`, url: file.uri }];
    l.rev += 1;
    return { ...l };
  },
  async deleteListingPhoto(id, key) {
    await wait(300);
    const l = own(id);
    l.images = l.images.filter((i) => i.key !== key);
    l.rev += 1;
    return { ...l };
  },
  async submitListing(id) {
    await wait();
    const l = own(id);
    if (!l.images.length) throw new ApiError('Some details are missing.', 400, 'INCOMPLETE', { missing: ['photo'] });
    l.status = 'submitted';
    l.submittedAt = now();
    l.rev += 1;
    return { ...l };
  },
  async withdrawListing(id) {
    await wait();
    const l = own(id);
    l.status = 'withdrawn';
    l.rev += 1;
    return { ...l };
  },
  async setAvailability(id, availability) {
    await wait(800);
    const l = own(id);
    l.availability = availability;
    l.availabilityAt = now();
    return { ...l };
  },

  async dashboard() {
    await wait();
    const a = me();
    const all = [...listings.values()];
    const live = all.filter((l) => l.status !== 'withdrawn');
    const tracked = live.filter((l) => l.stock.tracked);
    const costOf = (l: Listing) => (l.variants.length ? l.variants.reduce((n, v) => n + v.qty * (v.costPaise ?? l.costPaise), 0) : l.stock.qty * l.costPaise);
    const count = (s: Listing['status']) => all.filter((l) => l.status === s).length;
    return {
      linked: a.status === 'approved',
      products: { total: live.length, live: count('live'), waiting: count('submitted'), needsFix: count('changes_requested'), drafts: count('draft') },
      stock: {
        tracked: tracked.length, units: tracked.reduce((n, l) => n + l.stock.qty, 0), valuePaise: tracked.reduce((n, l) => n + costOf(l), 0),
        low: tracked.filter((l) => l.stock.state === 'low').length, out: tracked.filter((l) => l.stock.state === 'out').length,
      },
      lowStock: tracked.filter((l) => l.stock.state === 'low' || l.stock.state === 'out').sort((x, y) => x.stock.qty - y.stock.qty).slice(0, 10)
        .map((l) => ({ id: l.id, title: l.title, sku: l.sku, qty: l.stock.qty, lowAt: l.stock.lowAt, state: l.stock.state as 'low' | 'out' })),
      enquiriesWaiting: [...enquiries.values()].filter((e) => e.state === 'waiting').length,
      enquiriesWaitingMore: false,
      owedPaise: 1245000, // = the Payments tab total (945000 + 300000)
      recentMoves: stockMoves.slice(0, 5),
    };
  },
  async importListings(csv, apply) {
    await wait(600);
    const lines = csv.trim().split(/\r?\n/);
    const head = lines[0].toLowerCase().split(',').map((h) => h.trim().replace(/[\s_-]/g, ''));
    if (!head.includes('sku')) fail('The file needs a "sku" column — it is how each row finds its product.', 400, 'BAD_CSV');
    const rows = lines.slice(1).filter(Boolean).map((line, i) => {
      const cells = line.split(',');
      const cell = (k: string) => (cells[head.indexOf(k)] ?? '').trim();
      const sku = cell('sku');
      const found = [...listings.values()].find((l) => l.sku && l.sku.toLowerCase() === sku.toLowerCase());
      const errors: string[] = [];
      if (!sku) errors.push('SKU is empty');
      if (!found && cell('title').length < 3) errors.push('Title needs at least 3 characters.');
      if (!found && !/^\d+(\.\d{1,2})?$/.test(cell('cost'))) errors.push('Cost must be rupees, like 1800 or 1800.50');
      return { line: i + 2, sku, title: cell('title') || found?.title || '', action: found ? 'update' as const : 'create' as const, listingId: found?.id ?? null, errors, stock: cell('stock') ? Number(cell('stock')) : null };
    });
    const ok = rows.filter((r) => !r.errors.length);
    const summary = { rows: rows.length, create: ok.filter((r) => r.action === 'create').length, update: ok.filter((r) => r.action === 'update').length, withErrors: rows.length - ok.length };
    if (!apply) return { applied: false, summary, rows };
    if (summary.withErrors) fail(`Fix the ${summary.withErrors} rows with problems first. Nothing was saved.`, 400, 'IMPORT_HAS_ERRORS');
    return { applied: true, summary: { ...summary, saved: rows.length, failed: 0 }, rows: rows.map((r) => ({ ...r, saved: true, error: '' })) };
  },
  async listExpenses({ month, category = null, cursor, limit = 30 }) {
    await wait();
    me();
    const rows = expenses
      .filter((e) => (!month || e.day.startsWith(month)) && (!category || e.category === category))
      .sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : b.id.localeCompare(a.id)));
    const start = cursor ? Number(cursor) : 0;
    const page = rows.slice(start, start + limit);
    return { items: page, nextCursor: start + limit < rows.length ? String(start + limit) : null };
  },
  async labelsLink(input) {
    await wait();
    me();
    const problems: LabelProblem[] = [];
    if (input.units) {
      const u = input.units;
      const n = 'ids' in u ? u.ids.length : 'moveId' in u ? stockMoves.find((x) => x.id === u.moveId)?.serials.length ?? 0
        : [...serials.values()].filter((x) => x.listingId === u.listingId && x.status === 'in_stock').length;
      if (!n) fail('No units with serial numbers were found to print.', 400, 'NO_ITEMS');
      const each = input.format === 'a4-24' ? 24 : input.format === 'a4-65' ? 65 : 1;
      return { url: null, expiresAt: new Date(Date.now() + 600_000).toISOString(), labels: n, pages: Math.ceil(((each > 1 ? input.skip : 0) + n) / each) };
    }
    const items = input.items ?? [];
    for (const it of items) {
      const l = listings.get(it.listingId);
      const v = l && it.variantId ? l.variants.find((x) => x.id === it.variantId) : null;
      const code = v ? v.barcode || v.sku : l ? l.barcode || l.sku : '';
      if (!l || (it.variantId && !v)) problems.push({ listingId: it.listingId, variantId: it.variantId, name: '', variantName: '', reason: 'NOT_FOUND', message: 'This product was not found.' });
      else if (!code) problems.push({ listingId: l.id, variantId: it.variantId, name: l.title, variantName: v?.name ?? '', reason: 'NO_CODE', message: 'No barcode or SKU. Add one to the product first.' });
    }
    if (problems.length) {
      throw new ApiError(problems.length === 1 ? problems[0].message : `${problems.length} products cannot be printed yet.`, 400, 'LABELS_NOT_READY', { problems });
    }
    const labels = items.reduce((n, it) => n + it.copies, 0);
    const per = input.format === 'a4-24' ? 24 : input.format === 'a4-65' ? 65 : 1;
    return { url: null, expiresAt: new Date(Date.now() + 600_000).toISOString(), labels, pages: Math.ceil(((per > 1 ? input.skip : 0) + labels) / per) };
  },
  async stockReport({ from, to }) {
    await wait();
    const state = (qty: number, lowAt: number): StockReportRow['state'] => (qty <= 0 ? 'out' : lowAt > 0 && qty <= lowAt ? 'low' : 'ok');
    const rows: StockReportRow[] = [];
    for (const l of listings.values()) {
      if (!l.stock.tracked || l.status === 'withdrawn') continue;
      const cost = l.costPaise ?? 0;
      if (l.variants.length) {
        l.variants.forEach((v) => rows.push({ listingId: l.id, title: l.title, variant: v.name, sku: v.sku || l.sku, qty: v.qty, lowAt: l.stock.lowAt, costPaise: v.costPaise ?? cost, valuePaise: v.qty * (v.costPaise ?? cost), state: state(l.stock.qty, l.stock.lowAt) }));
      } else {
        rows.push({ listingId: l.id, title: l.title, variant: '', sku: l.sku, qty: l.stock.qty, lowAt: l.stock.lowAt, costPaise: cost, valuePaise: l.stock.qty * cost, state: state(l.stock.qty, l.stock.lowAt) });
      }
    }
    const inRange = stockMoves.filter((m) => m.at.slice(0, 10) >= from && m.at.slice(0, 10) <= to);
    const sum = (f: (m: StockMove) => number) => inRange.reduce((n, m) => n + f(m), 0);
    const sold = new Map<string, { listingId: string; title: string; qty: number }>();
    inRange.filter((m) => m.reason === 'sold').forEach((m) => {
      const t = sold.get(m.listingId) ?? { listingId: m.listingId, title: m.title, qty: 0 };
      t.qty -= m.delta;
      sold.set(m.listingId, t);
    });
    const report: StockReport = {
      from, to,
      onHand: {
        rows, more: false, products: new Set(rows.map((r) => r.listingId)).size,
        units: rows.reduce((n, r) => n + r.qty, 0), valuePaise: rows.reduce((n, r) => n + r.valuePaise, 0),
        low: rows.filter((r) => r.state === 'low').length, out: rows.filter((r) => r.state === 'out').length,
      },
      moved: {
        received: sum((m) => (m.reason === 'received' || m.reason === 'opening' ? m.delta : 0)),
        sold: sum((m) => (m.reason === 'sold' ? -m.delta : 0)),
        returned: sum((m) => (m.reason === 'returned' ? m.delta : 0)),
        damaged: sum((m) => (m.reason === 'damaged' ? -m.delta : 0)),
        found: sum((m) => ((m.reason === 'count' || m.reason === 'adjust') && m.delta > 0 ? m.delta : 0)),
        missing: sum((m) => ((m.reason === 'count' || m.reason === 'adjust') && m.delta < 0 ? -m.delta : 0)),
      },
      topSold: [...sold.values()].sort((a, b) => b.qty - a.qty).slice(0, 10),
    };
    return report;
  },
  async expenseReport({ to, months }) {
    await wait();
    const shift = (m: string, n: number) => {
      const [y, mo] = m.split('-').map(Number);
      const x = y * 12 + mo - 1 + n;
      return `${Math.floor(x / 12)}-${String((x % 12) + 1).padStart(2, '0')}`;
    };
    const list = Array.from({ length: months }, (_, i) => shift(to, i - months + 1));
    const inSpan = expenses.filter((e) => list.includes(e.day.slice(0, 7)));
    const cats = (rows: Expense[]) => {
      const m = new Map<ExpenseCategory, number>();
      rows.forEach((e) => m.set(e.category, (m.get(e.category) || 0) + e.amountPaise));
      return [...m].map(([category, totalPaise]) => ({ category, totalPaise })).sort((a, b) => b.totalPaise - a.totalPaise);
    };
    const monthsOut = list.map((month) => {
      const rows = inSpan.filter((e) => e.day.startsWith(month));
      return { month, totalPaise: rows.reduce((n, e) => n + e.amountPaise, 0), count: rows.length, byCategory: cats(rows) };
    });
    return { from: list[0], to, totalPaise: inSpan.reduce((n, e) => n + e.amountPaise, 0), months: monthsOut, byCategory: cats(inSpan) };
  },
  async createExpense(input, key) {
    await wait();
    if (me().status !== 'approved') fail('Your account is not approved yet.', 403, 'NOT_APPROVED');
    const earlier = expenses.find((e) => e.id === key);
    if (earlier) return earlier;
    const e: Expense = { ...input, id: key, createdAt: now() };
    expenses.push(e);
    return e;
  },
  async updateExpense(id, input) {
    await wait();
    const e = expenses.find((x) => x.id === id);
    if (!e) fail('Not found.', 404, 'NOT_FOUND');
    Object.assign(e!, input);
    return { ...e! };
  },
  async deleteExpense(id) {
    await wait();
    const i = expenses.findIndex((x) => x.id === id);
    if (i < 0) fail('Not found.', 404, 'NOT_FOUND');
    expenses.splice(i, 1);
  },
  async moveStock(id, input) {
    await wait();
    const l = own(id);
    const earlier = stockMoves.find((m) => m.id === input.key);
    if (earlier) return { listing: { ...l }, move: earlier, replayed: true };
    const v = input.variantId ? l.variants.find((x) => x.id === input.variantId) : undefined;
    if (l.variants.length && !v) fail('Choose which variant.', 400, 'INVALID_FIELD');
    const vid = v?.id ?? null;
    const gid = input.godown ?? MAIN;
    const g = godowns.find((x) => x.id === gid);
    if (!g) fail('That godown was not found. Reload and try again.', 400, 'UNKNOWN_GODOWN');
    if (!g!.active && input.type !== 'out' && input.type !== 'transfer') fail(`"${g!.name}" is closed. Reopen it first.`, 400, 'GODOWN_CLOSED');
    const to = input.type === 'transfer' ? godowns.find((x) => x.id === (input.toGodown ?? '')) : undefined;
    if (input.type === 'transfer' && (!to || !to.active)) fail('Choose an open godown to move it to.', 400, 'UNKNOWN_GODOWN');
    if (to && to.id === gid) fail('Choose two different godowns.', 400, 'SAME_GODOWN');
    if (input.makeCodes) input = { ...input, serials: Array.from({ length: input.qty ?? 0 }, () => `U-${Math.random().toString(36).slice(2, 7)}-${Math.random().toString(36).slice(2, 7)}`.toUpperCase()) };
    if (l.serialTracked && !input.serials) fail('This product is tracked by serial number. Scan or type the serial of each unit.', 400, 'SERIALS_REQUIRED');
    if (!l.serialTracked && input.serials?.length) fail('This product does not track serial numbers.', 400, 'SERIALS_NOT_TRACKED');
    const qty = input.serials ? input.serials.length : input.qty ?? 0;
    const unit = v ? v.qty : l.stock.qty;
    const rows = otherRows.get(l.id) ?? [];
    const here = gid === MAIN ? withMainQty(unit, rows, vid) : rows.find((r) => r.godownId === gid && r.variantId === vid)?.qty ?? 0;
    if ((input.type === 'out' || input.type === 'transfer') && qty > here) fail(`Only ${here} in stock at this godown. Use "Count" if the number is wrong.`, 409, 'NOT_ENOUGH_STOCK');

    // Serial checks (the server does the same, in one transaction).
    const reason = input.reason ?? (input.type === 'in' ? 'received' : input.type === 'out' ? 'sold' : input.type === 'transfer' ? 'transfer' : 'count');
    const keys = (input.serials ?? []).map(serialKey);
    if (l.serialTracked) {
      const mine = (u: SerialUnit) => u.listingId === l.id && u.variantId === vid;
      for (const [i, k] of keys.entries()) {
        const u = serials.get(k);
        const name = input.serials![i];
        if (input.type === 'in' && u && !(reason === 'returned' && mine(u) && u.status === 'sold')) fail(`${name} already recorded.`, 409, 'SERIAL_PROBLEM');
        if ((input.type === 'out' || input.type === 'transfer') && !(u && mine(u) && u.status === 'in_stock' && u.godownId === gid)) fail(`${name} not in stock at this godown.`, 409, 'SERIAL_PROBLEM');
        if (input.type === 'count' && u && (!mine(u) || (u.status === 'in_stock' && u.godownId !== gid))) fail(`${name} is in stock at another godown (move it instead).`, 409, 'SERIAL_PROBLEM');
      }
      const gname = (x: string) => godowns.find((d) => d.id === x)?.name ?? '';
      keys.forEach((k, i) => {
        const u = serials.get(k);
        if (input.type === 'in' || input.type === 'count') {
          serials.set(k, { ...(u ?? { id: nextId(), serial: input.serials![i], listingId: l.id, title: l.title, variantId: vid, variantName: v?.name ?? '', receivedAt: now(), soldAt: null }), status: 'in_stock', godownId: gid, godownName: gname(gid), soldAt: null } as SerialUnit);
        } else if (input.type === 'transfer') {
          serials.set(k, { ...u!, godownId: to!.id, godownName: to!.name });
        } else {
          serials.set(k, { ...u!, status: reason === 'sold' ? 'sold' : reason === 'damaged' ? 'damaged' : 'missing', soldAt: reason === 'sold' ? now() : u!.soldAt });
        }
      });
      if (input.type === 'count') {
        for (const [k, u] of serials) if (u.listingId === l.id && u.variantId === vid && u.status === 'in_stock' && u.godownId === gid && !keys.includes(k)) serials.set(k, { ...u, status: 'missing' });
      }
    }

    const atG = input.type === 'in' ? qty : input.type === 'out' ? -qty : input.type === 'count' ? qty - here : 0;
    const shiftRow = (list: GodownStock[], godownId: string, d: number) => {
      if (godownId === MAIN || d === 0) return list;
      const cur = list.find((r) => r.godownId === godownId && r.variantId === vid)?.qty ?? 0;
      const rest = list.filter((r) => !(r.godownId === godownId && r.variantId === vid));
      return cur + d > 0 ? [...rest, { godownId, variantId: vid, qty: cur + d }] : rest;
    };
    const nextRows = input.type === 'transfer' ? shiftRow(shiftRow(rows, gid, -qty), to!.id, qty) : shiftRow(rows, gid, atG);
    otherRows.set(l.id, nextRows);
    const delta = input.type === 'transfer' ? 0 : atG;
    const take = input.take ? takes.find((t) => t.id === input.take) : undefined;
    if (input.take && (!take || take.status !== 'open' || take.godownId !== gid)) fail('This stock take is finished, or is for another godown. Open Stock takes and start a new one.', 409, 'TAKE_CLOSED');
    if (take) { take.counts += 1; takeOf.set(input.key, take.id); }
    const rank = { untracked: 0, ok: 0, low: 1, out: 2 };
    const was = rank[l.stock.state];
    if (v) v.qty = unit + delta;
    l.stock = { ...l.stock, tracked: true };
    restock(l, v ? 0 : unit + delta);
    l.godownStock = withMain(l, nextRows);
    const move: StockMove = {
      id: input.key, listingId: l.id, variantId: vid, title: l.title, variantName: v?.name ?? '', reason, delta, qtyAfter: unit + delta,
      note: input.note ?? '', at: now(), godownId: gid, toGodownId: to?.id ?? null, qty, serials: keys,
      alert: rank[l.stock.state] > was ? (l.stock.state as 'low' | 'out') : null,
    };
    stockMoves.unshift(move);
    return { listing: { ...l }, move, replayed: false };
  },
  async salesInsights({ days, listingId }) {
    await wait();
    me();
    const start = Date.now() - days * 86_400_000;
    const sales = stockMoves.filter((m) => m.reason === 'sold' && (!listingId || m.listingId === listingId));
    const inTime = sales.filter((m) => Date.parse(m.at) > start);
    const day = (t: number) => new Date(t + 330 * 60_000).toISOString().slice(0, 10);
    const daily = Array.from({ length: days }, (_, i) => ({ day: day(Date.now() - (days - 1 - i) * 86_400_000), units: 0 }));
    inTime.forEach((m) => { const d = daily.find((x) => x.day === day(Date.parse(m.at))); if (d) d.units -= m.delta; });
    const items = [...listings.values()].filter((l) => l.stock.tracked && l.status !== 'withdrawn').map((l) => {
      const units = inTime.filter((m) => m.listingId === l.id).reduce((n, m) => n - m.delta, 0);
      return { listingId: l.id, title: l.title, units, valuePaise: units * (l.costPaise ?? 0), onHand: l.stock.qty };
    });
    return {
      days, from: daily[0].day, to: daily[days - 1].day, estimated: false, daily,
      units: inTime.reduce((n, m) => n - m.delta, 0),
      valuePaise: items.filter((p) => !listingId || p.listingId === listingId).reduce((n, p) => n + p.valuePaise, 0),
      returned: stockMoves.filter((m) => m.reason === 'returned' && Date.parse(m.at) > start).reduce((n, m) => n + m.delta, 0),
      previousUnits: sales.filter((m) => Date.parse(m.at) <= start && Date.parse(m.at) > start - days * 86_400_000).reduce((n, m) => n - m.delta, 0),
      best: listingId ? [] : items.filter((p) => p.units).sort((a, b) => b.units - a.units).slice(0, 10),
      slow: listingId ? [] : items.filter((p) => p.onHand).sort((a, b) => a.units - b.units).slice(0, 10),
    };
  },
  async listStockTakes() {
    await wait();
    me();
    return { items: takes.map((t) => ({ ...t })), nextCursor: null };
  },
  async startStockTake(godown) {
    await wait();
    me();
    const open = takes.find((t) => t.status === 'open' && t.godownId === godown);
    if (open) return { ...open };
    const t: StockTake = { id: nextId(), status: 'open', godownId: godown, godownName: godowns.find((g) => g.id === godown)?.name ?? '', counts: 0, startedAt: now(), finishedAt: null, totals: null };
    takes.unshift(t);
    return { ...t };
  },
  async stockTakeReport(id) {
    await wait();
    me();
    const t = takes.find((x) => x.id === id);
    if (!t) fail('Not found.', 404, 'NOT_FOUND');
    const by = new Map<string, StockTakeReport['rows'][number]>();
    stockMoves.filter((m) => takeOf.get(m.id) === id).reverse().forEach((m) => {
      const k = `${m.listingId}:${m.variantId ?? ''}`;
      const cost = listings.get(m.listingId)?.costPaise ?? 0;
      const diff = (by.get(k)?.diff ?? 0) + m.delta;
      by.set(k, { listingId: m.listingId, variantId: m.variantId, title: m.title, variantName: m.variantName, expected: m.qty - diff, counted: m.qty, diff, diffPaise: diff * cost, countedAt: m.at });
    });
    const rows = [...by.values()].sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
    const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((n, r) => n + f(r), 0);
    const notCounted = [...listings.values()].filter((l) => l.status !== 'withdrawn').flatMap((l) => l.godownStock.filter((g) => g.godownId === t!.godownId && !by.has(`${l.id}:${g.variantId ?? ''}`))
      .map((g) => ({ listingId: l.id, title: l.title, variantName: l.variants.find((v) => v.id === g.variantId)?.name ?? '', qty: g.qty })));
    return {
      take: { ...t! }, rows, more: false, notCounted, notCountedTotal: notCounted.length,
      totals: { products: rows.length, counted: sum((r) => r.counted), found: sum((r) => Math.max(r.diff, 0)), missing: sum((r) => Math.max(-r.diff, 0)), foundPaise: sum((r) => Math.max(r.diffPaise, 0)), missingPaise: sum((r) => Math.max(-r.diffPaise, 0)) },
    };
  },
  async finishStockTake(id) {
    const { totals } = await this.stockTakeReport(id);
    const t = takes.find((x) => x.id === id)!;
    if (t.status === 'open') Object.assign(t, { status: 'finished', finishedAt: now(), totals });
    return { ...t };
  },
  async paymentStatement(month) {
    const [{ items }, s] = [await this.listPayments({}), await this.paymentsSummary()];
    if (!s.linked) return { linked: false, month };
    const payments = items.filter((p) => p.state === 'paid' && p.paidAt?.slice(0, 7) === month);
    const bills = s.owed.bills.filter((b) => b.billDate.slice(0, 7) === month);
    return {
      linked: true, month, asOf: now().slice(0, 10), payments, bills, more: false,
      totals: payments.length ? [{ currency: 'INR', payments: payments.length, paidPaise: payments.reduce((n, p) => n + p.amountPaise, 0), creditUsedPaise: payments.reduce((n, p) => n + p.creditUsedPaise, 0), amountMissing: 0 }] : [],
      billsTotalPaise: bills.reduce((n, b) => n + (b.amountPaise ?? 0), 0), billsAmountMissing: bills.filter((b) => b.amountPaise === null).length,
      owedNow: { totalPaise: s.owed.totalPaise, more: false, amountMissing: s.owed.amountMissing }, creditNow: s.credit,
    };
  },
  async statementLink() {
    await wait();
    me();
    return { url: null, expiresAt: new Date(Date.now() + 600_000).toISOString() };
  },
  async lookupCode(code) {
    await wait(150);
    me();
    const k = code.replace(/\s/g, '').toLowerCase();
    const is = (x?: string) => !!x && x.toLowerCase() === k;
    const matches = [...listings.values()]
      .filter((l) => l.status !== 'withdrawn' && [l.barcode, l.sku, ...l.variants.flatMap((v) => [v.barcode, v.sku])].some(is))
      .map((l) => ({ listing: { ...l }, variantId: is(l.barcode) || is(l.sku) ? null : l.variants.find((v) => is(v.barcode) || is(v.sku))?.id ?? null }));
    return { code: code.replace(/\s/g, ''), matches, unit: await this.findSerial(code) };
  },
  async listGodowns() {
    await wait(150);
    me();
    return godowns.map((g) => ({
      ...g,
      units: [...listings.values()].filter((l) => l.status !== 'withdrawn').reduce((n, l) => n + l.godownStock.filter((r) => r.godownId === g.id).reduce((m, r) => m + r.qty, 0), 0),
    }));
  },
  async addGodown(name) {
    await wait();
    me();
    const n = name.trim();
    if (!n) fail('name is required.', 400, 'INVALID_FIELD');
    if (godowns.some((g) => g.name.toLowerCase() === n.toLowerCase())) fail(`You already have a godown called "${n}".`, 409, 'GODOWN_NAME_TAKEN');
    if (godowns.length > 10) fail('Up to 10 godowns besides the main one.', 409, 'TOO_MANY_GODOWNS');
    godowns.push({ id: nextId(), name: n, main: false, active: true });
    return this.listGodowns();
  },
  async updateGodown(gid, input) {
    await wait();
    me();
    const g = godowns.find((x) => x.id === gid);
    if (!g) fail('Not found.', 404, 'NOT_FOUND');
    if (input.name !== undefined) {
      const n = input.name.trim();
      if (godowns.some((x) => x.id !== gid && x.name.toLowerCase() === n.toLowerCase())) fail(`You already have a godown called "${n}".`, 409, 'GODOWN_NAME_TAKEN');
      g!.name = n;
    }
    if (input.active === false) {
      if (g!.main) fail('The main godown cannot be closed.', 400, 'MAIN_GODOWN');
      if ([...otherRows.values()].some((rows) => rows.some((r) => r.godownId === gid))) fail(`"${g!.name}" still has stock. Move it to another godown, or count it to 0, before closing.`, 409, 'GODOWN_HAS_STOCK');
      g!.active = false;
    }
    if (input.active === true) g!.active = true;
    return this.listGodowns();
  },
  async setSerialTracking(listingId, on) {
    await wait();
    const l = own(listingId);
    if (l.stock.qty > 0) fail(on ? 'Serial numbers can be turned on only while this product has no stock. Count it to 0 first, then receive the units with their serials.' : 'Serial numbers can be turned off only while this product has no stock.', 409, 'HAS_STOCK');
    l.serialTracked = on;
    return { ...l };
  },
  async listSerials(listingId, { status = 'in_stock', cursor, limit = 50 }) {
    await wait(150);
    own(listingId);
    const all = [...serials.values()].filter((u) => u.listingId === listingId && u.status === status);
    const start = cursor ? Number(cursor) : 0;
    return { items: all.slice(start, start + limit), nextCursor: start + limit < all.length ? String(start + limit) : null };
  },
  async findSerial(q) {
    await wait(200);
    me();
    const u = serials.get(serialKey(q));
    if (!u) return null;
    const l = listings.get(u.listingId);
    const months = l?.warrantyMonths ?? null;
    let warrantyUntil: string | null = null;
    if (u.status === 'sold' && u.soldAt && months) {
      const d = new Date(u.soldAt);
      d.setUTCMonth(d.getUTCMonth() + months);
      warrantyUntil = d.toISOString().slice(0, 10);
    }
    const key = serialKey(u.serial);
    const history = stockMoves.filter((m) => m.serials.includes(key)).map((m) => ({
      reason: m.reason, at: m.at, note: m.note, godownName: godownLabel(godowns, m.godownId), toGodownName: m.toGodownId ? godownLabel(godowns, m.toGodownId) : '',
    }));
    return { ...u, warrantyMonths: months, warrantyUntil, history };
  },
  async listStockMoves({ listingId = null, cursor, limit = 20 }) {
    await wait();
    me();
    const all = stockMoves.filter((m) => !listingId || m.listingId === listingId);
    const start = cursor ? Number(cursor) : 0;
    return { items: all.slice(start, start + limit), nextCursor: start + limit < all.length ? String(start + limit) : null };
  },

  async listEnquiries({ filter = 'open', cursor, limit = 20 }) {
    await wait();
    me();
    const all = [...enquiries.values()]
      .filter((e) => (filter === 'all' ? true : filter === 'closed' ? e.state === 'closed' : e.state !== 'closed'))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const start = cursor ? Number(cursor) : 0;
    const items = all.slice(start, start + limit).map(({ items: _i, reply: _r, ...summary }) => summary);
    return { items, nextCursor: start + limit < all.length ? String(start + limit) : null, linked: true };
  },
  async getEnquiry(id) {
    await wait();
    me();
    const e = enquiries.get(id);
    if (!e) fail('Not found.', 404, 'NOT_FOUND');
    return JSON.parse(JSON.stringify(e!)) as Enquiry;
  },
  async replyEnquiry(id, input) {
    await wait(700);
    me();
    const e = enquiries.get(id);
    if (!e) fail('Not found.', 404, 'NOT_FOUND');
    if (e!.state === 'closed') fail('Procurement has closed this enquiry, so it cannot be answered any more.', 409, 'ENQUIRY_CLOSED');
    e!.reply = {
      note: input.note ?? '',
      quotes: input.quotes.map((q) => ({
        itemId: q.itemId, available: q.available, unitPaise: q.unitPaise ?? null, gstRate: q.gstRate ?? null,
        gstIncluded: q.gstIncluded ?? false, dispatchDays: q.dispatchDays ?? null, note: q.note ?? '',
      })),
    };
    e!.state = 'replied';
    e!.repliedAt = e!.repliedAt ?? now();
    return JSON.parse(JSON.stringify(e!)) as Enquiry;
  },

  async paymentsSummary() {
    await wait();
    me();
    return {
      linked: true,
      owed: {
        totalPaise: 1_245_000,
        more: false,
        amountMissing: 1,
        bills: [
          { id: 'b1', number: 'SB-0041', billNumber: 'KAP/1123', billDate: '2026-11-18', dueDate: '2026-12-03', amountPaise: 945_000, paidPaise: 0, owedPaise: 945_000, orderNumber: 'AB-10233' },
          { id: 'b2', number: 'SB-0044', billNumber: 'KAP/1131', billDate: '2026-11-24', dueDate: '2026-12-09', amountPaise: 500_000, paidPaise: 200_000, owedPaise: 300_000, orderNumber: '' },
          { id: 'b3', number: 'SB-0047', billNumber: 'KAP/1140', billDate: '2026-11-27', dueDate: '2026-12-12', amountPaise: null, paidPaise: 0, owedPaise: null, orderNumber: 'AB-10301' },
        ],
      },
      credit: [{ currency: 'INR', owedToUsPaise: 150_000 }],
    };
  },
  async listPayments({ cursor }) {
    await wait();
    me();
    if (cursor) return { items: [], nextCursor: null, linked: true };
    const day = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
    return {
      linked: true,
      nextCursor: null,
      items: [
        { id: 'p1', number: 'PR-0912', state: 'approved', currency: 'INR', amountPaise: 300_000, creditUsedPaise: 0, byCredit: false, paidAt: null, reference: '', orderNumber: '', createdAt: day(1) },
        { id: 'p2', number: 'PR-0874', state: 'paid', currency: 'INR', amountPaise: 1_820_050, creditUsedPaise: 150_000, byCredit: false, paidAt: day(4), reference: 'HDFCN52026112412345', orderNumber: 'AB-10188', createdAt: day(6) },
        { id: 'p3', number: 'PR-0850', state: 'paid', currency: 'INR', amountPaise: 945_000, creditUsedPaise: 0, byCredit: false, paidAt: day(12), reference: '432198765012', orderNumber: 'AB-10102', createdAt: day(13) },
      ],
    };
  },

  async updates() {
    await wait();
    const h = (hours: number) => new Date(Date.now() - hours * 3600_000).toISOString();
    const { roles } = me();
    const notifications = [
      ...(roles?.buyer ? [{ id: 'u0', kind: 'enquiry' as const, at: h(1), title: 'Your quote is ready', body: 'QT-DEMO02: open it to check the prices and accept.', note: '', target: { type: 'quote' as const, id: 'q2' } }] : []),
      { id: 'u1', kind: 'enquiry' as const, at: h(2), title: 'New enquiry', body: 'ENQ-2611-014: 2 items — reply with your price.', note: '', target: { type: 'enquiry' as const, id: 'enq1' } },
      { id: 'u2', kind: 'listing' as const, at: h(20), title: 'Product needs a fix', body: 'Ceramic brake pads, front: procurement asked for a change.', note: 'Please add a clear photo of the box with the part number.', target: { type: 'profile' as const } },
      { id: 'u3', kind: 'payment' as const, at: h(96), title: 'Payment sent', body: '₹18,200.50 sent (PR-0874).', note: '', target: { type: 'payments' as const } },
      { id: 'u4', kind: 'account' as const, at: h(400), title: 'You are approved', body: 'Your account is approved. You can add products now.', note: '', target: { type: 'profile' as const } },
    ];
    return { notifications, unread: notifications.filter((x) => !updatesSeenAt || x.at > updatesSeenAt).length, seenAt: updatesSeenAt };
  },
  async markUpdatesSeen() {
    await wait(150);
    updatesSeenAt = now();
  },

  // The demo has no server to push from: accept and forget.
  async registerPush() {
    await wait(50);
  },
  async unregisterPush() {
    await wait(50);
  },
};

/** Stand-in for procurement, used by the dev-only buttons on the status screens. */
export const mockAdmin = {
  setAccountStatus(status: AccountStatus, note = '') {
    const a = me();
    a.status = status;
    a.reviewNote = note;
  },
};
