/**
 * Demo data for couriers, installers and the Approvals tab (EXPO_PUBLIC_WS_MOCK=1):
 * made up, in memory, nothing sent anywhere. The approval kinds follow the demo
 * person's team the way the server's own rules do.
 */
import { ApiError } from './http';
import { mockMe } from './mock';
import type { CourierPayment, InstallerRequest, InstallerRequestRow, OpsApi, OrderInstaller } from './ops';
import type { ApprovalSection } from '../lib/approvals';
import type { CourierPartner } from '../lib/couriers';
import type { InstallerRow } from '../lib/installerForm';

const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

function demoSections(): ApprovalSection[] {
  const me = mockMe();
  const admin = me.role === 'admin';
  const team = me.staff?.team;
  const head = !!me.staff?.isHead;
  const s = (key: string, label: string, count: number | null, hoursAgo: number | null): ApprovalSection => ({
    key, group: 'orders', label, hint: `Demo: ${label.toLowerCase()} waiting for a decision.`, href: `/team/approvals#${key}`,
    count, oldestAt: hoursAgo === null ? null : ago(hoursAgo),
  });
  const out: ApprovalSection[] = [];
  if (admin || team === 'accounts') {
    out.push(s('bank_transfers', 'Bank transfers to confirm', 1, 3), s('payments', 'Payments & expenses', 2, 26),
      s('extra_charges', 'Extra charges', 0, null), s('price_corrections', 'Price corrections', 1, 50),
      s('out_of_stock_refunds', 'Out-of-stock refunds', null, null), s('supplier_credit', 'Supplier refunds & credit', 0, null),
      s('supplier_changes', 'Supplier changes', 0, null));
  }
  if (admin || (team === 'marketing' && head)) out.push(s('customer_decisions', 'Customer decisions', null, null), s('google_reviews', 'Google review screenshots', 2, 5), s('order_claims', 'Website orders claimed by GTM', 1, 2));
  if (admin || head) out.push(s('task_dates', 'Task dates', 1, 4), s('leave', 'Leave requests', 1, 30));
  return out;
}

export function createMockOpsApi(): OpsApi {
  const me = mockMe();
  const manages = me.role === 'admin' || me.staff?.team === 'procurement' || me.staff?.team === 'operations';
  const canEdit = manages || me.staff?.team === 'accounts';
  const base = { contactPerson: '', email: '', gstin: '', address: '', notes: '', bankChangedBy: '', updatedAt: ago(48) };
  let partners: CourierPartner[] = [
    {
      ...base, id: 'c1', name: 'Delhivery (Kochi hub)', phone: '98470 11111', active: true, bankChangedAt: null,
      payment: { method: 'bank', upiId: '', accountName: 'Delhivery Ltd', accountNumber: manages ? '50200012345678' : '', accountMasked: 'XXXXXX5678', ifsc: 'HDFC0001234', swift: '', bankName: 'HDFC', hasQr: false, qrUpdatedAt: null },
      can: { edit: canEdit, recordPayment: manages },
      totals: { waiting: 1850, approved: 900, onHold: 0, outstanding: 2750, paid: 12400, pendingCount: 2 },
    },
    {
      ...base, id: 'c2', name: 'Local runner — Anil', phone: '98950 22222', active: true, bankChangedAt: ago(30), bankChangedBy: 'Demo Staff',
      payment: { method: 'qr', upiId: '', accountName: '', accountNumber: '', accountMasked: '', ifsc: '', swift: '', bankName: '', hasQr: true, qrUpdatedAt: ago(30) },
      can: { edit: canEdit, recordPayment: manages },
      totals: { waiting: 0, approved: 0, onHold: 300, outstanding: 300, paid: 2100, pendingCount: 1 },
    },
  ];
  let payments: CourierPayment[] = [
    { id: 'cp1', number: 'PR-0520', createdAt: ago(20), payee: { name: 'Delhivery (Kochi hub)' }, requestedBy: 'Arun', teamLabel: 'Operations', status: 'submitted', statusLabel: 'Waiting for approval', amount: 1850 },
    { id: 'cp2', number: 'PR-0511', createdAt: ago(70), payee: { name: 'Delhivery (Kochi hub)' }, requestedBy: 'Vikram', teamLabel: 'Procurement', status: 'approved', statusLabel: 'Approved', amount: 900 },
    { id: 'cp3', number: 'PR-0498', createdAt: ago(200), payee: { name: 'Local runner — Anil' }, requestedBy: 'Arun', teamLabel: 'Operations', status: 'approved', statusLabel: 'On hold', amount: 300, hold: { reason: 'Bill missing', byName: 'Demo Admin' } },
  ];
  let installers: (InstallerRow & Record<string, unknown>)[] = [
    { _id: 'i1', name: 'Kakkanad Car Care', slug: 'kakkanad-car-care-kochi', city: 'Kochi', state: 'Kerala', pincode: '682030', phone: '+919847012345', isActive: true, address: 'Seaport-Airport Rd', lat: 10.0159, lng: 76.3419, services: ['Android screen fitting'], brands: ['Autobacs'], photos: [], openingHours: [{ day: 'Monday', opens: '09:30', closes: '19:00' }], hoursNote: '', description: '', googleMapsUrl: '', whatsapp: '', email: '' },
    { _id: 'i2', name: 'Calicut Auto Fit', slug: 'calicut-auto-fit-kozhikode', city: 'Kozhikode', state: 'Kerala', pincode: '673001', isActive: false, isDemo: true, lat: 11.2588, lng: 75.7804 },
  ];
  const find = (id: string) => {
    const p = partners.find((x) => x.id === id);
    if (!p) throw new ApiError('Courier partner not found.', 404);
    return p;
  };
  const installerStaff = () => {
    if (!(me.role === 'admin' || me.staff?.team === 'operations')) throw new ApiError('Not allowed.', 403);
  };

  // ── installer needed ──
  const LABELS = { needed: 'Installer needed', found: 'Installer found', done: 'Fitting done' } as const;
  type Need = { rev: number; request: InstallerRequest | null; history: OrderInstaller['history'] };
  const needs = new Map<string, Need>([['o1', {
    rev: 1,
    request: { status: 'needed', statusLabel: LABELS.needed, note: 'Wants the camera fitted at home, weekend only.', neededAt: ago(3), neededBy: 'Demo Seller', neededByTeam: 'sales', installer: null, operationsNote: '', updatedAt: ago(3) },
    history: [{ at: ago(3), by: 'Demo Seller', team: 'sales', action: 'Marked: customer needs an installer', note: 'Wants the camera fitted at home, weekend only.' }],
  }]]);
  const finds = me.role === 'admin' || me.staff?.team === 'operations';
  const needView = (orderId: string): OrderInstaller => {
    const n = needs.get(orderId) ?? { rev: 0, request: null, history: [] };
    const r = n.request;
    return {
      orderId, rev: n.rev, request: r, waitingForPayment: false, history: [...n.history],
      can: { mark: !r, editNote: !!r, remove: !!r && (r.status === 'needed' || finds), record: !!r && finds },
    };
  };
  const changeNeed = async (orderId: string, rev: number, action: string, note: string, next: (r: InstallerRequest | null) => InstallerRequest | null) => {
    await wait(400);
    const n = needs.get(orderId) ?? { rev: 0, request: null, history: [] };
    if (n.rev !== rev) throw new ApiError('Someone else just changed this. Please check it and try again.', 409);
    needs.set(orderId, { rev: n.rev + 1, request: next(n.request), history: [{ at: new Date().toISOString(), by: me.name, team: me.staff?.team ?? '', action, note }, ...n.history] });
    return needView(orderId);
  };

  return {
    async installerRequests({ status, q }) {
      await wait();
      installerStaff();
      const rows: InstallerRequestRow[] = [...needs].flatMap(([id, n]) => (n.request && n.request.status === (status ?? 'needed') ? [{
        id, orderNumber: 'AB-24117', createdAt: ago(5), orderStatus: 'processing', customer: { name: 'Demo Customer', phone: '9800000001' },
        city: 'Kochi, Kerala', soldBy: 'Demo Seller', items: ['Reverse camera × 1'], request: n.request,
      }] : []));
      const t = (q ?? '').trim().toLowerCase();
      return { requests: rows.filter((r) => !t || `${r.orderNumber} ${r.customer.name}`.toLowerCase().includes(t)), nextCursor: null };
    },
    // The demo runs with the installer journey off, as the live switch starts.
    async installerJourneyOn() { return false; },
    async installerStep() { throw new ApiError('This step is switched off.', 409); },
    // …and with the order life cycle off.
    async lifeCycle() { return null; },
    async saveLifeCycle() { throw new ApiError('This step is switched off.', 409); },
    async orderInstaller(id) { await wait(); return needView(id); },
    markInstallerNeeded: (id, note) => changeNeed(id, needView(id).rev, 'Marked: customer needs an installer', note, () => ({
      status: 'needed', statusLabel: LABELS.needed, note, neededAt: new Date().toISOString(), neededBy: me.name, neededByTeam: me.staff?.team ?? '',
      installer: null, operationsNote: '', updatedAt: new Date().toISOString(),
    })),
    editInstallerNote: (id, rev, note) => changeNeed(id, rev, 'Note changed', note, (r) => r && { ...r, note }),
    removeInstallerNeed: (id, rev, reason) => changeNeed(id, rev, 'Installer not needed', reason, () => null),
    async recordInstaller(id, rev, d) {
      if (d.status !== 'needed' && !d.name.trim()) throw new ApiError("Enter the installer's name.", 400);
      return changeNeed(id, rev, LABELS[d.status], d.note, (r) => r && {
        ...r, status: d.status, statusLabel: LABELS[d.status], operationsNote: d.note,
        installer: d.status === 'needed' ? null : { installerId: d.installerId, name: d.name.trim(), phone: d.phone, place: d.place, date: d.date },
      });
    },

    async approvalSummary() {
      await wait();
      const sections = demoSections();
      return { sections, total: sections.reduce((n, s) => n + (s.count || 0), 0) };
    },

    async couriers(status, _after, q = '') {
      await wait();
      return { partners: partners.filter((p) => (status === 'all' ? true : status === 'active' ? p.active : !p.active) && p.name.toLowerCase().includes(q.toLowerCase())), nextAfter: null };
    },
    async courier(id) { await wait(); return find(id); },
    async saveCourier(body, id) {
      await wait(400);
      if (id && !find(id).can.edit) throw new ApiError('Only procurement, accounts, operations or an admin edit courier partners.', 403);
      if (!id && !manages) throw new ApiError('Only procurement, operations or an admin add courier partners.', 403);
      const prev = id ? find(id) : null;
      const next: CourierPartner = {
        ...base, ...(prev ?? {}), ...body, id: id ?? `c${Date.now()}`, active: prev?.active ?? true, bankChangedAt: prev?.bankChangedAt ?? null,
        payment: { ...body.payment, accountMasked: body.payment.accountNumber ? `XXXXXX${body.payment.accountNumber.slice(-4)}` : prev?.payment.accountMasked ?? '', hasQr: prev?.payment.hasQr ?? false, qrUpdatedAt: prev?.payment.qrUpdatedAt ?? null },
        can: { edit: canEdit, recordPayment: manages }, totals: prev?.totals ?? { waiting: 0, approved: 0, onHold: 0, outstanding: 0, paid: 0, pendingCount: 0 },
      };
      partners = prev ? partners.map((p) => (p.id === id ? next : p)) : [next, ...partners];
      return next;
    },
    async setCourierActive(id, active) {
      await wait();
      const p = { ...find(id), active };
      partners = partners.map((x) => (x.id === id ? p : x));
      return p;
    },
    async uploadCourierQr(id) {
      await wait(400);
      const p = { ...find(id), payment: { ...find(id).payment, method: 'qr' as const, hasQr: true, qrUpdatedAt: new Date().toISOString() } };
      partners = partners.map((x) => (x.id === id ? p : x));
      return p;
    },
    async courierPayments(tab, partner) {
      await wait();
      const by: Record<string, (p: CourierPayment) => boolean> = {
        pending: (p) => p.status === 'submitted' || p.status === 'approved',
        waiting: (p) => p.status === 'submitted',
        approved: (p) => p.status === 'approved' && !p.hold,
        on_hold: (p) => !!p.hold,
        paid: (p) => p.status === 'paid',
        closed: (p) => p.status === 'declined' || p.status === 'cancelled',
        incomplete: (p) => p.status === 'incomplete',
        all: (p) => p.status !== 'incomplete',
      };
      const name = partner ? find(partner).name : null;
      return { requests: payments.filter((p) => by[tab](p) && (!name || p.payee.name === name)), nextCursor: null };
    },
    async recordCourierPayment(id, input) {
      await wait(400);
      const p = find(id);
      if (!p.can.recordPayment) throw new ApiError('Only procurement, operations or an admin record courier payments.', 403);
      const row: CourierPayment = {
        id: `cp${Date.now()}`, number: `PR-0${600 + payments.length}`, createdAt: new Date().toISOString(), payee: { name: p.name },
        requestedBy: me.name, teamLabel: me.staff?.teamLabel ?? 'Admin', status: 'submitted', statusLabel: 'Waiting for approval', amount: Number(input.amount),
      };
      payments = [row, ...payments];
      return { id: row.id, number: row.number, amount: row.amount, payee: row.payee };
    },
    async saveCourierExpense(fields, _files, id) {
      await wait(400);
      if (!manages) throw new ApiError('Only operations or procurement record courier payments.', 403);
      const v = Object.fromEntries(fields);
      const name = v.courierPartnerId ? find(v.courierPartnerId).name : '';
      const missing = [...(name ? [] : ['Courier partner']), ...(v.amount ? [] : ['Amount'])];
      const row: CourierPayment = {
        id: id ?? `cp${Date.now()}`, number: payments.find((p) => p.id === id)?.number ?? `PR-0${600 + payments.length}`, createdAt: new Date().toISOString(), payee: { name },
        requestedBy: me.name, teamLabel: me.staff?.teamLabel ?? 'Admin', status: missing.length ? 'incomplete' : 'submitted',
        statusLabel: missing.length ? 'Details missing' : 'Waiting for approval', amount: Number(v.amount || 0), missing,
        paidAlready: v.paid === 'true' ? { method: v.method, on: v.paidOn || null, reference: v.reference } : null,
      };
      payments = [row, ...payments.filter((p) => p.id !== id)];
      return { ...row, payment: null, hold: null, kind: 'expense', status: missing.length ? 'incomplete' : 'submitted', payee: { name }, files: [], history: [], can: {} };
    },
    async orderLookup(q) {
      await wait();
      return [{ id: 'o1', number: '#DD97FE16', customer: 'Demo Customer', total: 12500, createdAt: ago(30) }].filter((o) => `${o.number} ${o.customer}`.toLowerCase().includes(q.toLowerCase()));
    },

    async installers({ status, q }) {
      await wait();
      installerStaff();
      const t = (q ?? '').trim().toLowerCase();
      const items = installers.filter((i) => (status === 'all' || (status === 'active') === i.isActive)
        && (!t || `${i.name} ${i.city} ${i.state} ${i.pincode}`.toLowerCase().includes(t)));
      return { items, nextCursor: null, summary: items.length };
    },
    async installer(id) {
      await wait();
      installerStaff();
      const i = installers.find((x) => x._id === id);
      if (!i) throw new ApiError('Installer not found', 404);
      return i;
    },
    async lookupPlace(place) {
      await wait(500);
      if (!place.trim()) throw new ApiError('Paste a Google Maps link or an address.', 400);
      return { lat: 9.9816, lng: 76.2999, name: 'Demo Fitting Centre', address: 'MG Road', city: 'Kochi', state: 'Kerala', pincode: '682016', googleMapsUrl: '', source: 'address' };
    },
    async saveInstaller(body, id) {
      await wait(400);
      installerStaff();
      if (!body.name.trim()) throw new ApiError('Please fix the highlighted fields.', 400, undefined, { errors: { name: 'Enter the business name.' } });
      const row = { ...body, _id: id ?? `i${Date.now()}`, slug: body.slug ?? body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), lat: Number(body.lat), lng: Number(body.lng) };
      installers = id ? installers.map((i) => (i._id === id ? { ...i, ...row } : i)) : [row as never, ...installers];
    },
    async removeInstaller(id) {
      await wait();
      if (me.role !== 'admin') throw new ApiError('Not authorized as an admin', 403);
      installers = installers.filter((i) => i._id !== id);
    },
    async installerPhotoTarget() { await wait(); return { provider: 'mock' }; },
  };
}
