/**
 * Demo data for previews (EXPO_PUBLIC_WS_MOCK=1): made-up people, orders and
 * leads, in memory. Nothing is sent anywhere; the app shows a DEMO DATA ribbon.
 * EXPO_PUBLIC_WS_MOCK_TEAM picks whose view to preview (sales head by default).
 */
import type { Resolved } from './resolve';
import { ApiError } from './http';
import { mockSellingOrder } from './dealMock';
import { FOLLOW_UP_OPTIONS } from '../lib/leads';
import type { FollowUpInput, LeadsApi } from './leads';
import type { OrderList, OrdersApi } from './orders';
import type { StaffApi } from './staff';
import type {
  ProductChanges,
  LeadWrite, Me, MetaLead, MetaLeadDetail, OrderRow, StaffProfile, WebsiteLeadDetail, WorkOrder,
} from './types';

const wait = (ms = 200) => new Promise((r) => setTimeout(r, ms));
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

const PROFILES: Record<string, StaffProfile> = {
  sales: { team: 'sales', teamLabel: 'GTM', isHead: true, gtmRole: 'head', roleLabel: 'GTM head', canSell: true },
  accounts: { team: 'accounts', teamLabel: 'Accounts', isHead: false, roleLabel: null, canSell: false },
  operations: { team: 'operations', teamLabel: 'Operations', isHead: false, roleLabel: null, canSell: false },
  marketing: { team: 'marketing', teamLabel: 'Marketing', isHead: true, roleLabel: null, canSell: false },
  procurement: { team: 'procurement', teamLabel: 'Procurement', isHead: true, roleLabel: null, canSell: false },
};

export function mockMe(): Me {
  const team = process.env.EXPO_PUBLIC_WS_MOCK_TEAM || 'sales';
  // The admin (CEO) belongs to no team: `staff` is null, as on the real login.
  if (team === 'admin') return { id: 'u-me', name: 'Demo Admin', email: 'demo@example.test', role: 'admin', staff: null };
  return { id: 'u-me', name: 'Demo Staff', email: 'demo@example.test', role: 'staff', staff: PROFILES[team] ?? PROFILES.sales };
}

/**
 * Demo sign-in survives a browser reload (web preview only), so a deep link such
 * as /tasks/t102 opens in the demo. Never used by a real build.
 */
export const mockSession = {
  get: (): boolean => {
    try { return globalThis.localStorage?.getItem('rv-workspace.demo-signed-in') === '1'; } catch { return false; }
  },
  set: (on: boolean): void => {
    try {
      if (on) globalThis.localStorage?.setItem('rv-workspace.demo-signed-in', '1');
      else globalThis.localStorage?.removeItem('rv-workspace.demo-signed-in');
    } catch { /* storage blocked: the demo just asks again */ }
  },
};

export function createMockStaffApi(): StaffApi & { signedIn: () => boolean } {
  let signed = false;
  return {
    signedIn: () => signed,
    async login(identifier, password) {
      await wait();
      if (!identifier.trim() || password.length < 4) throw new ApiError('Wrong email or password.', 401);
      signed = true;
      mockSession.set(true);
    },
    async loginWithGoogle() {
      await wait();
      signed = true;
      mockSession.set(true);
    },
    async logout() {
      signed = false;
      mockSession.set(false);
    },
    async me() {
      await wait();
      return mockMe();
    },
  };
}

// ── orders ──
const ORDERS: OrderRow[] = [
  {
    id: 'o1', orderNumber: 'AB-24117', createdAt: ago(5), paidAt: ago(4), status: 'processing', paymentStatus: 'paid', totalAmount: 18400,
    items: [{ name: 'Pioneer SPH-10BT stereo', variantLabel: null, quantity: 1, price: 18400 }],
    customer: { name: 'Arjun Menon', email: 'arjun@example.test', phone: '9800000001' },
    shippingAddress: { city: 'Kochi', state: 'Kerala', postalCode: '682001', addressLine1: '12 Marine Drive' },
    salesPerson: 'Demo Staff', source: 'sales', buyerType: 'b2b', workflowSummary: 'With supplier', workflowStage: 'with_supplier',
  },
  {
    id: 'o2', orderNumber: 'AB-24112', createdAt: ago(28), paidAt: ago(27), status: 'shipped', paymentStatus: 'paid', totalAmount: 6250,
    items: [{ name: 'Seat cover set — Hilux', variantLabel: 'Black', quantity: 1, price: 6250 }],
    customer: { name: 'Fatima Khan', email: 'fatima@example.test', phone: '9800000002' },
    shippingAddress: { city: 'Bengaluru', state: 'Karnataka', postalCode: '560001' },
    salesPerson: 'Website', source: 'website', workflowSummary: 'Shipped — 1 parcel', workflowStage: 'shipped',
  },
  {
    id: 'o3', orderNumber: 'AB-24109', createdAt: ago(50), paidAt: null, status: 'awaiting_payment', paymentStatus: 'pending', totalAmount: 42900,
    items: [{ name: 'Roof rack — Thar', variantLabel: null, quantity: 1, price: 42900 }],
    customer: { name: 'Rahul Nair', email: 'rahul@example.test', phone: '9800000003' },
    shippingAddress: { city: 'Thrissur', state: 'Kerala' },
    salesPerson: 'Demo Staff', source: 'sales', linkState: 'active',
  },
];

const WORK: WorkOrder = {
  id: 'o1', orderNumber: 'AB-24117', createdAt: ago(5), paidAt: ago(4), status: 'processing', paymentStatus: 'paid', totalAmount: 18400,
  source: 'sales', soldBy: 'Demo Staff', customer: ORDERS[0].customer, city: 'Kochi', summary: 'With supplier', summaryStage: 'with_supplier',
  shippingAddress: { fullName: 'Arjun Menon', phone: '9800000001', houseNumber: '12', addressLine1: 'Marine Drive', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
  lines: [
    { itemId: 'l1', name: 'Pioneer SPH-10BT stereo', sku: 'PIO-SPH10', variantLabel: null, quantity: 1, price: 18400, stage: 'with_supplier', stageLabel: 'Ordered from supplier', supplierName: 'Demo Supplier', actions: ['ship', 'supplier_parts'], unshipped: 1,
      supplierParts: [{ id: 'main', what: '', supplierName: 'Demo Supplier', status: 'active', state: 'ordered' }] },
    { itemId: 'l2', name: 'Reverse camera', sku: 'CAM-R1', variantLabel: null, quantity: 1, price: 0, stage: 'own_stock', stageLabel: 'Our warehouse', actions: ['dispatch_own'], unshipped: 1 },
  ],
  parcels: [],
  payment: { razorpayPaymentId: 'pay_DEMO0000000001' },
  money: {
    lines: [{ itemId: 'l1', quantity: 1, price: 18400, listPrice: null, lineTotal: 18400, gst: 2806.78 }, { itemId: 'l2', quantity: 1, price: 0, listPrice: null, lineTotal: 0 }],
    itemsTotal: 18400, subtotal: 18400, discount: 0, couponCode: '', shipping: 0, tax: 2806.78, total: 18400,
  },
  shipsFrom: {
    rev: null, canConfirm: process.env.EXPO_PUBLIC_WS_MOCK_TEAM === 'procurement', confirmedAt: null, confirmedBy: '', customer: null,
    lines: [
      { itemId: 'l1', settable: true, places: [{ own: false, supplierName: 'Demo Supplier', confirmedCity: '', suggestedCity: 'Coimbatore' }] },
      { itemId: 'l2', settable: true, places: [{ own: true, supplierName: '', confirmedCity: '', suggestedCity: 'Kochi' }] },
    ],
  },
  // Demo procurement view: both dispatch forms show.
  canShip: true,
  canDispatchOwn: true,
  canContactCustomer: true,
  history: [
    { at: ago(4), by: 'Razorpay', team: '', action: 'Paid', item: '', note: '' },
    { at: ago(3), by: 'Procurement', team: 'procurement', action: 'Ordered from supplier', item: 'Pioneer SPH-10BT stereo', note: '' },
  ],
};

/** Demo work orders as they are now (a demo dispatch replaces one). */
const workStore = new Map<string, WorkOrder>();

export function setMockWorkOrder(o: WorkOrder): void {
  workStore.set(o.id, o);
}

export function mockWorkOrder(id: string): WorkOrder {
  const kept = workStore.get(id);
  if (kept) return kept;
  if (id === 'o1') return WORK;
  const o = ORDERS.find((x) => x.id === id);
  if (!o) throw new ApiError('Order not found.', 404);
  return {
    ...WORK, ...o, soldBy: o.salesPerson, city: o.shippingAddress?.city ?? '', summary: o.workflowSummary ?? null, source: o.source ?? 'website',
    canShip: false, canDispatchOwn: false, canRaiseReturn: o.status === 'shipped' || o.status === 'delivered',
    lines: o.items.map((it, i) => ({ itemId: `l${i}`, ...it, stage: 'shipped', stageLabel: 'Shipped', actions: [], unshipped: 0 })),
    parcels: [{
      id: 'p1', sequence: 1, status: 'shipped', courier: 'DTDC', courierCode: 'DTDC', trackingNumber: 'D12345678', shippedAt: ago(20), deliveredAt: null,
      items: o.items.map((it) => ({ name: it.name, quantity: it.quantity })),
      steps: [{ status: 'in_transit', label: 'In transit', note: '', at: ago(10), by: 'Operations' }],
      eta: { date: ago(48).slice(0, 10), setBy: 'Operations', setAt: ago(60) }, etaState: 'overdue', canExplainOverdue: true,
      canEdit: true, canUndoDelivered: process.env.EXPO_PUBLIC_WS_MOCK_TEAM === 'operations',
      photos: [{ id: 'ph1', url: 'https://placehold.co/400x400/png?text=Parcel', contentType: 'image/png', name: 'parcel.jpg' }],
    }],
  };
}

const changeStore = new Map<string, ProductChanges>();
export function setMockProductChanges(id: string, c: ProductChanges): void { changeStore.set(id, c); }
export function mockProductChanges(id: string): ProductChanges {
  const kept = changeStore.get(id);
  if (kept) return kept;
  const agreementChannels = [{ value: 'phone', label: 'Phone call' }, { value: 'whatsapp', label: 'WhatsApp' }, { value: 'email', label: 'Email' }];
  if (id !== 'o2') return { changes: [], invoiceNeedsReplacing: false, changeable: id === 'o1' ? [{ lineId: 'l2', name: 'Reverse camera', quantity: 1 }] : [], agreementChannels };
  return {
    invoiceNeedsReplacing: false, changeable: [], agreementChannels,
    changes: [{
      id: 'pc1', from: { name: 'Seat cover set, tan', quantity: 1 }, to: { name: 'Seat cover set, black', quantity: 1 }, by: 'Demo Marketing head', at: ago(24),
      agreement: { howLabel: 'Phone call', at: ago(25), note: 'Black is fine', proof: [] }, money: { old: 6250, new: 6250, difference: 0, settlement: 'none' },
      moneyStatus: '', absorbReason: '', waitingForPayment: false, undone: null,
    }],
  };
}

const pins = new Set<string>();

export function createMockOrdersApi(): OrdersApi {
  const pick = (list: OrderList) =>
    list === 'on_hold' ? [] : list === 'delivered' ? [] : list === 'processing' ? ORDERS.filter((o) => o.paymentStatus === 'paid') : ORDERS;
  return {
    async list(list, { q, filters }) {
      await wait();
      const word = (q ?? filters?.q ?? '').trim().toLowerCase();
      const seller = list === 'mine' || list === 'on_hold';
      const orders = pick(list)
        .filter((o) => !word || `${o.orderNumber} ${o.customer.name}`.toLowerCase().includes(word))
        .filter((o) => seller || filters?.payment !== 'pay_later' || o.payLater?.due)
        .filter((o) => !filters?.source || o.source === filters.source)
        .map((o) => ({ ...o, pinned: pins.has(o.id) }))
        .sort((a, b) => Number(b.pinned) - Number(a.pinned));
      return { orders, nextCursor: null, summary: { count: orders.length, total: null, capped: false } };
    },
    async productChanges(id) {
      await wait();
      return mockProductChanges(id);
    },
    async setPinned(id, pinned) {
      await wait();
      if (pinned && !pins.has(id) && pins.size >= 5) throw new ApiError('You can pin up to 5 orders. Unpin one first.', 409);
      if (pinned) pins.add(id); else pins.delete(id);
    },
    async workOrder(id) {
      await wait();
      return mockWorkOrder(id);
    },
    async shipsFromCities() { return ['Bengaluru', 'Chennai', 'Coimbatore', 'Hyderabad', 'Kochi', 'Mumbai', 'Pune', 'Thrissur']; },
    async confirmShipsFrom(id, body) {
      await wait();
      const o = mockWorkOrder(id);
      const s = o.shipsFrom!;
      const cityFor = (itemId: string, own: boolean, name: string) => body.places.find((x) => x.itemId === itemId && !!x.own === own && (own || x.supplierName === name))?.city;
      const next: WorkOrder = {
        ...o,
        shipsFrom: {
          ...s, rev: (s.rev ?? 0) + 1, confirmedAt: new Date().toISOString(), confirmedBy: 'Demo Staff', customer: { from: [...new Set(body.places.map((p) => p.city))].join(', '), to: o.city },
          lines: s.lines.map((l) => ({ ...l, places: l.places.map((p) => ({ ...p, confirmedCity: cityFor(l.itemId, p.own, p.supplierName) ?? p.confirmedCity })) })),
        },
      };
      setMockWorkOrder(next);
      return next;
    },
    async salesOrder(id) {
      await wait();
      const o = ORDERS.find((x) => x.id === id);
      if (!o) throw new ApiError('Order not found.', 404);
      return mockSellingOrder(o);
    },
  };
}

// ── leads ──
const web: WebsiteLeadDetail[] = [
  {
    id: 'l1', name: 'Vivek S', status: 'new', source: 'abandoned_cart',
    detail: { total: 12999, itemCount: 2, productName: null, makeModel: 'Toyota Hilux', city: 'Kozhikode', orderNumber: null,
      items: [{ name: 'LED fog lamps', variantLabel: null, quantity: 1, removed: false }, { name: 'Mud flaps', variantLabel: 'Set of 4', quantity: 1, removed: false }] },
    followUpStatus: null, hasPurchased: false, returning: true, createdAt: ago(3), lastUpdateAt: ago(3),
    followingUp: null, quietDays: 0, contact: { name: 'Vivek S', phone: '9800000011', email: 'vivek@example.test' }, history: [],
  },
  {
    id: 'l2', name: 'Meera P', status: 'contacted', source: 'consultation',
    detail: { total: null, itemCount: null, productName: 'Android stereo', makeModel: 'Maruti Swift', city: 'Chennai', orderNumber: null },
    followUpStatus: { status: 'responded', label: 'Responded', at: ago(20) }, hasPurchased: false, returning: false,
    createdAt: ago(40), lastUpdateAt: ago(20), followingUp: { repId: 'u-me', name: 'Demo Staff', at: ago(30), mine: true },
    quietDays: 0, contact: { phone: '9800000012', email: '' },
    history: [{ id: 'h1', type: 'follow_up', label: 'Follow-up · Responded', at: ago(20), who: 'Demo Staff', notes: 'Wants a quote for the 9-inch one.', followUpStatus: 'responded' }],
  },
  {
    id: 'l3', name: 'Asha Menon', status: 'contacted', source: 'qr_coupon',
    detail: { total: null, itemCount: null, productName: null, makeModel: null, city: null, orderNumber: null },
    followUpStatus: null, hasPurchased: false, returning: false, createdAt: ago(3), lastUpdateAt: ago(1),
    followingUp: { repId: 'u-me', name: 'Demo Staff', at: ago(1), mine: true }, quietDays: 0, nextFollowUp: { at: ago(-20), overdue: false },
    contact: { phone: '9800000501', email: 'asha@example.test' }, history: [],
    coupon: {
      kind: 'qr', code: 'DEMO-AAAA', status: 'unused', expiresAt: ago(-120), minOrder: 1000, stage: { key: 'cart', at: ago(1) }, order: null, noBuyReason: null,
      reasons: [{ key: 'price', label: 'Price too high', needsNote: false }, { key: 'delivery', label: 'Delivery charge or time', needsNote: false }, { key: 'later', label: 'Will buy later', needsNote: false }, { key: 'other', label: 'Other reason', needsNote: true }],
    },
  },
];
const meta: MetaLeadDetail[] = [
  {
    id: 'm1', tab: 'Suspension', leadDate: ago(6), dateRaw: '', dateHasTime: true, name: 'Joseph K', phone: '9800000021', email: '', contactHidden: false,
    revision: 1, salesPerson: '', extras: [{ label: 'which_vehicle_do_you_own?', value: 'Hilux', readOnly: false }],
    rowNumber: 14, removedFromSheet: false, reschedules: 2, lateReason: null, explanation: null, sheet: { waiting: false, problem: null },
    others: [{ tab: 'Lights', product: 'Light bar', followingUp: 'Demo Seller' }], inWebsiteLeads: true, followUp1: 'Called, asked to ring back', followUp2: '',
    edits: [{ at: ago(4), who: 'Demo Staff', changes: [{ field: 'Product / form', from: '', to: 'Old Man Emu kit' }] }],
    product: 'Old Man Emu kit', campaign: 'Hilux Dec', status: 'Call later', followUpStatus: { status: 'no_response', label: 'No response', at: ago(5) },
    followingUp: { userId: 'u-me', name: 'Demo Staff', at: ago(6), mine: true }, quietDays: 0,
    nextFollowUp: { at: ago(1), overdue: true, overdueMinutes: 60, dueSoon: false, lateReasonNeeded: true },
    history: [{ type: 'follow_up', label: 'Follow-up · No response', at: ago(5), who: 'Demo Staff', notes: '', nextAt: ago(1) }],
  },
  {
    id: 'm2', tab: 'Lights', leadDate: ago(2), dateRaw: '', name: 'Anita R', phone: '9800000022', email: 'anita@example.test', contactHidden: false,
    product: 'Light bar', campaign: 'Night drive', status: '', followUpStatus: null, followingUp: null, quietDays: 0, nextFollowUp: null, history: [],
    sheet: { waiting: false, problem: 'not_in_sheet' },
  },
  {
    id: 'm3', tab: 'Lights', leadDate: ago(30), dateRaw: '', name: 'Suresh B', phone: '9800000023', email: '', contactHidden: false,
    product: 'Fog lamps', campaign: 'Night drive', status: '', followUpStatus: null, quietDays: 0, history: [],
    followingUp: { userId: 'u-2', name: 'Demo Seller', at: ago(28), mine: false },
    nextFollowUp: { at: ago(3), overdue: true, overdueMinutes: 180, dueSoon: false, lateReasonNeeded: true },
  },
];

function write<L extends { id: string }>(list: L[], id: string, change: (l: L) => L): LeadWrite<L> {
  const i = list.findIndex((l) => l.id === id);
  if (i < 0) throw new ApiError('Lead not found.', 404);
  list[i] = change(list[i]);
  return { outcome: 'ok', lead: list[i] };
}
const mine = { repId: 'u-me', userId: 'u-me', name: 'Demo Staff', at: new Date().toISOString(), mine: true };
const logged = (input: FollowUpInput) => ({
  followUpStatus: { status: input.status, label: FOLLOW_UP_OPTIONS.find((o) => o.value === input.status)?.label ?? input.status, at: new Date().toISOString() },
});

const SELLERS = [{ userId: 'u-me', name: 'Demo Staff' }, { userId: 'u-2', name: 'Demo Seller' }];
const given = (userId: string) => ({ repId: userId, userId, name: SELLERS.find((s) => s.userId === userId)!.name, at: new Date().toISOString(), mine: userId === 'u-me' });

export function mockSetLeadResolved(kind: 'website' | 'meta', id: string, resolved: Resolved | null) {
  const line = { id: `r${Date.now()}`, type: resolved ? 'resolve' : 'reopen', label: resolved ? `Resolved: ${resolved.label}` : 'Opened again', at: new Date().toISOString(), who: 'Demo Staff', notes: resolved?.note ?? '' };
  if (kind === 'website') write(web, id, (l) => ({ ...l, resolved, status: resolved ? 'lost' : 'contacted', history: [line, ...l.history] }));
  else write(meta, id, (l) => ({ ...l, resolved, history: [line, ...l.history] }));
}

export function createMockLeadsApi(): LeadsApi {
  const filter = <L extends { followingUp: { mine: boolean } | null; resolved?: Resolved | null }>(rows: L[], view: string) =>
    rows.filter((l) => !!l.resolved === (view === 'resolved')).map((l) => ({ ...l, canResolve: true })).filter((l) => (view === 'mine' ? l.followingUp?.mine : view === 'free' ? !l.followingUp : true));
  const named = (q?: string) => (l: { name: string }) => !q || l.name.toLowerCase().includes(q.toLowerCase());
  const picked = (person?: string, followUp?: string) => (l: { followingUp: { userId?: string; repId?: string } | null; followUpStatus?: { status: string } | null }) =>
    (!person || (l.followingUp?.userId ?? l.followingUp?.repId) === person) && (!followUp || (followUp === 'none' ? !l.followUpStatus : l.followUpStatus?.status === followUp));
  return {
    websitePeople: async () => SELLERS,
    websiteFilterPeople: async () => SELLERS.map((s) => ({ value: s.userId, label: s.name })),
    metaFilterPeople: async () => SELLERS.map((s) => ({ value: s.userId, label: s.name })),
    websiteMove: async (id, userId) => write(web, id, (l) => ({ ...l, followingUp: given(userId) })),
    websiteEdit: async (id, next) => write(web, id, (l) => ({ ...l, name: next.name, contact: next })),
    metaPeople: async () => SELLERS,
    metaMove: async (id, userId) => write(meta, id, (l) => ({ ...l, followingUp: given(userId) })),
    metaEdit: async (id, { revision, changes, extras }) => write(meta, id, (l) => ({ ...l, ...(changes as Partial<MetaLeadDetail>), revision: revision + 1, extras: l.extras?.map((x) => ({ ...x, value: extras[x.label] ?? x.value })) })),
    async websiteList({ view, q, person, followUp }) {
      await wait();
      return { leads: filter(web, view).filter(named(q)).filter(picked(person, followUp)), nextCursor: null, you: { canFollowUp: true, canReassign: true, repId: 'u-me' } };
    },
    async website(id) {
      await wait();
      const l = web.find((x) => x.id === id);
      if (!l) throw new ApiError('Lead not found.', 404);
      if (id !== web[0].id) return { ...l, canResolve: true };
      // The first lead came from Instagram and is still waiting; they wrote on WhatsApp and called too.
      return {
        ...l, canResolve: true,
        whatsapp: { phone: '+919800000401', needsHuman: true, lastMessageAt: ago(0.2), preview: { dir: 'in', text: 'Is the roof rack available?', type: 'text' } },
        phone: {
          calls: [{
            id: 'c1', phone: '9800000011', customerName: 'Vivek S', leadId: 'l1', status: 'missed', durationSec: 0, startedAt: ago(1), agent: null, agentPhone: null, usualAgent: null,
            callback: { needed: true, owner: null, doneAt: null, doneByName: '', how: null }, hasRecording: false, canPlay: false, canMarkCalledBack: true,
          }],
          orders: [{ id: 'o3', ref: 'AB-24109', status: 'awaiting_payment', total: 42900, createdAt: ago(50) }],
        }, detail: { ...l.detail, instagram: { username: 'demo.customer', keywords: ['PRICE'] } },
        instagramChat: { id: '9000001', needsHuman: true, lastMessageAt: ago(21), replyUntil: ago(-3), preview: { text: 'Is this available for my Hilux?', dir: 'in', type: 'text' } },
      };
    },
    websiteTake: async (id) => write(web, id, (l) => ({ ...l, followingUp: mine })),
    websiteRelease: async (id) => write(web, id, (l) => ({ ...l, followingUp: null })),
    websiteFollowUp: async (id, input) => write(web, id, (l) => ({ ...l, ...logged(input) })),
    websiteReschedule: async (id) => write(web, id, (l) => l),

    async metaList({ view, q, person, followUp, tab }) {
      await wait();
      return { leads: (filter(meta, view) as MetaLead[]).filter(named(q)).filter(picked(person, followUp)).filter((l) => !tab || l.tab === tab), nextCursor: null, you: { userId: 'u-me', canEdit: true, canFollowUp: true, canManage: true, canReview: true }, tabs: [{ name: 'Leads', rows: 40 }, { name: 'Project enquiries', rows: 6 }],
        sync: { lastSuccessAt: ago(0.1), connected: true, stale: false, columnsMoved: [], skippedTabs: ['Old leads'], writeBack: { pending: 1, notInSheet: 1, lastSuccessAt: ago(0.2), error: null, robotEmail: null } } };
    },
    async meta(id) {
      await wait();
      const l = meta.find((x) => x.id === id);
      if (!l) throw new ApiError('Lead not found.', 404);
      return { lead: { ...l, canResolve: true }, you: { userId: 'u-me', canEdit: true, canFollowUp: true, canManage: true, canReview: true } };
    },
    metaTake: async (id) => write(meta, id, (l) => ({ ...l, followingUp: mine })),
    metaRelease: async (id) => write(meta, id, (l) => ({ ...l, followingUp: null, nextFollowUp: null })),
    metaFollowUp: async (id, input) =>
      write(meta, id, (l) => ({
        ...l, ...logged(input),
        nextFollowUp: input.nextAt ? { at: input.nextAt, overdue: false, overdueMinutes: 0, dueSoon: false, lateReasonNeeded: false } : null,
      })),
    metaReschedule: async (id, { nextAt }) =>
      write(meta, id, (l) => ({ ...l, nextFollowUp: { at: nextAt, overdue: false, overdueMinutes: 0, dueSoon: false, lateReasonNeeded: false } })),
    metaAsk: async (id, question) => write(meta, id, (l) => {
      if (l.explanation?.open) throw new ApiError('An explanation is already waiting on this lead.', 409);
      return { ...l, explanation: { question, askedBy: 'Demo Staff', askedAt: new Date().toISOString(), answer: '', answeredAt: null, open: true, canAnswer: false } };
    }),
    metaAnswer: async (id, answer) => write(meta, id, (l) => ({ ...l, explanation: l.explanation ? { ...l.explanation, answer, answeredAt: new Date().toISOString(), open: false, canAnswer: false } : null })),
    async metaActivity(days) {
      await wait();
      return {
        days, from: ago(days * 24),
        people: [
          { userId: 'u-me', name: 'Demo Staff', holding: 4, overdue: 1, dueToday: 2, openExplanations: 0, taken: 3, followUps: 9, onTime: 8, late: 1, rescheduled: 2, avgMinutesToFirst: 35, onTimeRate: 89 },
          { userId: 'u-2', name: 'Demo Seller', holding: 6, overdue: 2, dueToday: 1, openExplanations: 1, taken: 2, followUps: 5, onTime: 3, late: 2, rescheduled: 0, avgMinutesToFirst: null, onTimeRate: 60 },
        ],
        overdue: [{ id: 'm3', name: 'Suresh B', product: 'Fog lamps', tab: 'Lights', followingUp: 'Demo Seller', dueAt: ago(3), overdueMinutes: 180, lateReason: '', explanationOpen: false }],
        reasons: [{ leadId: 'm1', tab: 'Suspension', product: 'Old Man Emu kit', type: 'reschedule', label: 'Moved the next follow-up', who: 'Demo Staff', at: ago(5), text: 'Customer asked us to call on Friday' }],
      };
    },
  };
}
