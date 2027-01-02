/**
 * Demo data for returns work, suppliers and supplier enquiries
 * (EXPO_PUBLIC_WS_MOCK=1), in memory. Nothing is sent anywhere. The demo walks
 * the same steps as the server (a second press is refused with a 409) and its
 * amounts are fixed demo figures — never worked out here. The demo account
 * number is made up.
 */
import { ApiError } from './http';
import type { ReturnQueue, ReturnRow, SupplierRow } from './queues';
import type { EnquiryFull, ReturnCase, ReturnClaim, SupplierFull, SupplierInput, SupplierLocation, SupplyApi } from './supply';

/** A few real places for the demo; the live list is the server's. */
const DEMO_STATES = [
  { code: '29', name: 'Karnataka', districts: [{ code: '525', name: 'Bengaluru Urban', aka: ['Bangalore'] }] },
  { code: '32', name: 'Kerala', districts: [
    { code: '555', name: 'Ernakulam', aka: ['Kochi', 'Cochin'] }, { code: '564', name: 'Pathanamthitta', aka: [] }, { code: '567', name: 'Wayanad', aka: ['Wynad'] },
  ] },
];
const DEMO_TOWNS: Record<string, string[]> = { 525: ['Bengaluru'], 555: ['Aluva', 'Kochi'], 564: ['Adoor', 'Pandalam', 'Pathanamthitta', 'Ranni'], 567: ['Kalpetta', 'Mananthavady'] };
const demoCity = (code: string) => (code === '555' ? 'Kochi' : code === '525' ? 'Bengaluru' : DEMO_STATES[1].districts.find((d) => d.code === code)?.name ?? '');
function demoLocation(l: SupplierInput['location']): SupplierLocation | null {
  const state = DEMO_STATES.find((s) => s.code === l?.stateCode);
  const district = state?.districts.find((d) => d.code === l?.districtCode);
  return state && district ? { stateCode: state.code, state: state.name, districtCode: district.code, district: district.name, place: l?.place ?? '' } : null;
}

const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const now = () => new Date().toISOString();

const NO_CAN: ReturnCase['can'] = {
  review: false, pickup: false, droppedAtStore: false, received: false, supplierCheck: false,
  inspect: false, refund: false, supplierClaims: false, supplierMoney: false, edit: false,
};

function base(id: string, ref: string, over: Partial<ReturnCase>): ReturnCase {
  return {
    id, ref, orderId: 'o2', orderNumber: 'AB-10377', customer: 'Meera S', status: 'pending', stage: 'To check',
    origin: 'customer', destination: null, supplierName: null, pickupMode: null, pickupAttempts: 0,
    problemDescription: 'The seat covers do not fit the 2023 model.', raisedBy: null, seller: 'Website',
    customerContact: { name: 'Meera S', phone: '9800000041' },
    updatedAt: ago(30),
    lines: [{ key: 'l1', orderItemId: 'l1', name: 'Seat cover set', quantity: 1, unitPrice: 4200, reason: 'wrong_fitment_info', reasonLabel: 'Website said it fits, but it does not', fault: { claimed: 'ours', confirmed: null, note: null } }],
    evidence: { video: null, videoLink: null, proofOfPurchase: null, images: [] },
    files: [], destinationOptions: { suppliers: ['Om Auto Parts'] }, courier: null, pickup: null, inspection: null,
    rejectionReason: null, refundDetail: null, supplierClaims: [], repeatReturns: 1,
    timeline: [{ status: 'pending', note: 'Return raised on the website', timestamp: ago(30) }],
    can: { ...NO_CAN }, editLock: null,
    ...over,
  };
}

const CLAIM: ReturnClaim = { _id: 'cl1', status: 'open', supplierName: 'Om Auto Parts' };

let cases: ReturnCase[] = [
  base('rc1', 'RT-0101', {
    origin: 'staff', raisedBy: 'Demo Staff', can: { ...NO_CAN, review: true, edit: true, editReason: true, editRemoveLine: true },
    evidence: { video: null, videoLink: 'https://drive.google.com/file/d/demo', proofOfPurchase: null, images: [{ url: 'https://example.com/p1.jpg' }, { url: 'https://example.com/p2.jpg' }] },
    lines: [
      { key: 'l1', orderItemId: 'l1', name: 'Seat cover set', quantity: 2, unitPrice: 4200, reason: 'wrong_fitment_info', reasonLabel: 'Website said it fits, but it does not', fault: { claimed: 'ours', confirmed: null, note: null } },
      { key: 'l1b', orderItemId: 'l1b', name: 'Floor mats', quantity: 1, unitPrice: 1800, reason: 'wrong_item', reasonLabel: 'Wrong item shipped', fault: { claimed: 'ours', confirmed: null, note: null } },
    ],
  }),
  base('rc2', 'RT-0102', {
    customer: 'Anil P', orderNumber: 'AB-10402', status: 'approved', stage: 'Pickup to arrange', destination: 'warehouse',
    customerContact: { name: 'Anil P', phone: '9800000052' }, can: { ...NO_CAN, pickup: true, droppedAtStore: true },
    lines: [{ key: 'l2', orderItemId: 'l2', name: 'Roof rack', quantity: 1, unitPrice: 12800, reasonLabel: 'Ordered the wrong model or size', fault: { claimed: 'customer', confirmed: 'customer', note: null } }],
  }),
  base('rc3', 'RT-0103', {
    customer: 'Shree Motors', orderNumber: 'AB-10391', status: 'received', stage: 'To inspect', destination: 'warehouse', pickupMode: 'courier',
    courier: { provider: 'Delhivery', trackingNumber: 'DL44120', bookedAt: ago(50) }, can: { ...NO_CAN, inspect: true },
    lines: [{ key: 'l3', orderItemId: 'l3', name: 'Bull bar', quantity: 1, unitPrice: 18500, reasonLabel: 'Changed their mind', fault: { claimed: 'customer', confirmed: 'customer', note: null } }],
  }),
  base('rc4', 'RT-0104', {
    customer: 'Karthik Rao', orderNumber: 'AB-10418', status: 'received', stage: 'Supplier claim', destination: 'warehouse', pickupMode: 'courier',
    inspection: { passed: true, notes: 'Unused, box intact.', disposition: 'return_to_supplier' }, supplierName: 'Om Auto Parts',
    supplierClaims: [CLAIM], can: { ...NO_CAN, supplierClaims: true },
  }),
  base('rc5', 'RT-0105', {
    customer: 'Nisha Thomas', orderNumber: 'AB-24098', status: 'approved', stage: 'Going to the supplier', destination: 'supplier', supplierName: 'Om Auto Parts',
    can: { ...NO_CAN, pickup: true },
  }),
];

const QUEUE_OF: Record<string, ReturnQueue[]> = {
  rc1: ['review', 'all', 'mine'], rc2: ['pickup', 'all'], rc3: ['inspect', 'all'], rc4: ['supplier', 'all'], rc5: ['supplier_pickup', 'all'],
};

/** The list rows the Returns screen shows for a tab, from the same demo returns the detail opens. */
export function mockReturnRows(queue: ReturnQueue): ReturnRow[] {
  return cases.filter((c) => QUEUE_OF[c.id]?.includes(queue)).map((c) => ({
    id: c.id, ref: c.ref, orderId: c.orderId, orderNumber: c.orderNumber, customer: c.customer,
    items: c.lines.map((l) => ({ name: l.name, quantity: l.quantity, reasonLabel: l.reasonLabel })),
    status: c.status, stage: c.stage, supplierName: c.supplierName, refund: { status: 'pending', amount: 0 }, createdAt: ago(30), ageDays: 1,
  }));
}

let suppliers: SupplierFull[] = [
  {
    id: 's1', name: 'Om Auto Parts', contactPerson: 'Mr. Shah', phone: '+91 98200 00000', email: 'om@example.test', gstin: '', address: 'Mumbai', notes: '',
    payment: { method: 'bank', upiId: '', accountName: 'Om Auto Parts', accountNumber: '000011114471', accountMasked: 'XXXXXXXX4471', ifsc: 'HDFC0001234', swift: '', bankName: 'HDFC' },
    active: true, bankChangedAt: null, bankChangedBy: '', updatedAt: ago(200), can: { edit: true, revealAccount: false },
  },
  {
    id: 's2', name: 'Speedline Accessories', contactPerson: '', phone: '9811100000', email: '', gstin: '', address: '', notes: '',
    payment: { method: 'upi', upiId: 'speedline@okhdfc', accountName: '', accountNumber: '', accountMasked: '', ifsc: '', swift: '', bankName: '' },
    active: true, bankChangedAt: null, bankChangedBy: '', updatedAt: ago(90), can: { edit: true, revealAccount: false },
  },
];
let supplierSeq = 3;

const team = () => process.env.EXPO_PUBLIC_WS_MOCK_TEAM || 'sales';
/** What this demo person gets: procurement edits and sees the number; accounts must ask for it. */
function seen(s: SupplierFull): SupplierFull {
  const edits = team() === 'procurement';
  return { ...s, payment: { ...s.payment, accountNumber: edits ? s.payment.accountNumber : '' }, can: { edit: edits, revealAccount: !edits && !!s.payment.accountMasked } };
}

/** The directory rows (never the full account number). */
export function mockSupplierRows(status: string, q?: string): SupplierRow[] {
  const word = (q || '').toLowerCase();
  return suppliers
    .filter((s) => (status === 'all' ? true : status === 'inactive' ? !s.active : s.active))
    .filter((s) => !word || s.name.toLowerCase().includes(word))
    .map((s) => {
      const v = seen(s);
      return {
        id: s.id, name: s.name, contactPerson: s.contactPerson, phone: s.phone, email: s.email, gstin: s.gstin, active: s.active,
        payment: { method: s.payment.method, accountMasked: s.payment.accountMasked, upiId: s.payment.upiId, bankName: s.payment.bankName },
        bankChangedAt: s.bankChangedAt, bankChangedBy: s.bankChangedBy, can: v.can,
      };
    });
}

let enquiry: EnquiryFull = {
  id: 'e1', ref: 'EQ-0042', status: 'sent', neededBy: null, deliverTo: 'Kochi warehouse', notes: 'Black finish only.', showTargetPrice: false,
  contactName: 'Demo Staff', createdByName: 'Demo Staff', createdAt: ago(20), updatedAt: ago(20),
  closedAt: null, closedByName: '', closeNote: '', chosenSupplierRow: null,
  items: [{ id: 'i1', name: 'Fender flares, Thar 2023', brand: '', partNo: '', fitment: 'Mahindra Thar 2023', qty: 2, unit: 'pcs', targetPaise: null, note: '' }],
  suppliers: [
    { id: 'row1', supplierId: 's1', name: 'Om Auto Parts', phone: '+91 98200 00000', sentAt: ago(19), repliedAt: ago(5), repliedVia: 'staff', note: 'Can send Monday', quotes: [{ itemId: 'i1', unitPaise: 320000, gstRate: 18, gstIncluded: false, available: 'yes', dispatchDays: 3, note: '' }] },
    { id: 'row2', supplierId: 's2', name: 'Speedline Accessories', phone: '9811100000', sentAt: null, repliedAt: null, note: '', quotes: [] },
  ],
  best: { i1: 'row1' },
};

const madeWith = new Set<string>();

export function createMockSupplyApi(): SupplyApi {
  const find = (id: string) => {
    const r = cases.find((c) => c.id === id);
    if (!r) throw new ApiError('Return not found.', 404);
    return r;
  };
  const save = (id: string, next: ReturnCase, note: string) => {
    const withNote = { ...next, timeline: [...next.timeline, { status: next.status, note, timestamp: now() }] };
    cases = cases.map((c) => (c.id === id ? withNote : c));
    return withNote;
  };
  const stale = () => new ApiError('This step was already done — the return has been read again.', 409);
  const sup = (id: string) => {
    const s = suppliers.find((x) => x.id === id);
    if (!s) throw new ApiError('Supplier not found.', 404);
    return s;
  };
  const fromInput = ({ location, ...v }: SupplierInput): Pick<SupplierFull, keyof SupplierInput> => ({
    ...v, ...(location === undefined ? {} : { location: demoLocation(location), shipsFromCity: location ? demoCity(location.districtCode) : '' }), payment: { ...v.payment, accountMasked: v.payment.accountNumber ? `XXXXXXXX${v.payment.accountNumber.slice(-4)}` : '' },
  });
  const enq = (id: string) => {
    if (id !== enquiry.id) throw new ApiError('Enquiry not found.', 404);
    return enquiry;
  };

  return {
    async returnCase(id) { await wait(); return find(id); },
    async editReturn(id, body) {
      await wait(400);
      const r = find(id);
      if (!r.can.edit) throw new ApiError(r.editLock || 'This return can no longer be edited.', 409);
      if (body.updatedAt !== r.updatedAt) throw new ApiError('Someone else changed this return just now. It has been read again — check it and try once more.', 409);
      const lines = r.lines.flatMap((l, i) => {
        const c = body.lines?.find((x) => x.key === (l.key ?? l.orderItemId ?? String(i)));
        if (c?.remove) return [];
        return [{ ...l, quantity: c?.quantity ?? l.quantity, reason: c?.reason ?? l.reason }];
      });
      return save(id, {
        ...r, lines, updatedAt: now(),
        problemDescription: body.description ?? r.problemDescription,
        evidence: { ...r.evidence, images: body.evidence?.keepImages ? r.evidence.images.filter((_, i) => body.evidence!.keepImages!.includes(i)) : r.evidence.images, videoLink: body.evidence?.videoLink ?? r.evidence.videoLink },
        refundDetail: body.pickupCost ? { ...(r.refundDetail ?? {}), pickupDeduction: body.pickupCost.rupees, pickupDeductionReason: body.pickupCost.reason } : r.refundDetail,
      }, 'Return edited');
    },
    async returnRaiseOptions(orderId) {
      await wait();
      const day = 24 * 3600_000;
      const at = (d: number) => new Date(Date.now() + d * day).toISOString();
      return {
        orderId, orderNumber: 'AB-24112', customer: 'Fatima Khan', paid: true, repeatReturns: 1,
        lines: [
          { itemId: 'li1', name: 'Thar fender flare set', unitPrice: 5200, quantity: 2, returnableQuantity: 2, deliveredAt: at(-3), windowEnds: { ours: at(4), customer: at(1) }, returnableForCustomerReason: true },
          { itemId: 'li2', name: 'LED fog lamp pair', unitPrice: 1050, quantity: 1, returnableQuantity: 1, deliveredAt: at(-5), windowEnds: { ours: at(2), customer: at(-1) }, returnableForCustomerReason: true },
        ],
      };
    },
    async returnUploadTargets() { await wait(200); return { provider: 'mock' }; },
    async raiseReturn(body) {
      await wait(600);
      if (!body.images.length) throw new ApiError('Add at least one photo the customer sent.', 400);
      return { id: 'r1', ref: 'RT-DEMO' };
    },
    async returnAction(id, step, body) {
      await wait(400);
      const r = find(id);
      const claimStep = /^\/?claims\/([^/]+)\/(.+)$/.exec(step);
      if (claimStep) {
        const c = r.supplierClaims.find((x) => x._id === claimStep[1]);
        if (!c) throw new ApiError('Supplier claim not found.', 404);
        const put = (next: ReturnClaim, can: Partial<ReturnCase['can']>, note: string) =>
          save(id, { ...r, supplierClaims: r.supplierClaims.map((x) => (x._id === c._id ? next : x)), can: { ...r.can, ...can } }, note);
        switch (claimStep[2]) {
          case 'answer':
            if (c.status !== 'open') throw stale();
            return put({ ...c, status: body.accepted ? 'accepted' : 'rejected', answer: { accepted: !!body.accepted, reference: (body.reference as string) || null, note: (body.note as string) || null }, loss: { recorded: !body.accepted } }, {}, 'Supplier answered');
          case 'ship-back':
            if (c.shipBack?.trackingNumber) throw stale();
            return put({ ...c, shipBack: { courier: String(body.courier), trackingNumber: String(body.trackingNumber) } }, {}, 'Sent back to the supplier');
          case 'settlement':
            if (c.status !== 'accepted') throw stale();
            // Demo figure: the amount typed, stored as the server would (paise).
            return put({ ...c, status: 'promised', settlement: { kind: body.kind as 'credit_note', amountPaise: body.amountRupees ? Math.round(Number(body.amountRupees) * 100) : null, reference: (body.reference as string) || null, promisedAt: now() } }, { supplierMoney: team() === 'accounts' }, 'Supplier promised a settlement');
          case 'received':
            if (c.status !== 'promised') throw stale();
            return put({ ...c, status: 'settled', settlement: { ...c.settlement!, received: { method: (body.method as 'bank') || null, utr: (body.utr as string) || null, deductedFromRef: (body.deductedFromRef as string) || null, note: (body.note as string) || null, byName: 'Demo Staff', at: now() } } }, {}, 'Received from the supplier');
          default:
            throw new ApiError('Not available in the demo.', 404);
        }
      }
      switch (step.replace(/^\//, '')) {
        case 'review':
          if (!r.can.review) throw stale();
          if (body.decision === 'reject') return save(id, { ...r, status: 'rejected', stage: 'Rejected', rejectionReason: String(body.rejectionReason), can: { ...NO_CAN } }, 'Rejected');
          return save(id, {
            ...r, status: 'approved', stage: 'Pickup to arrange',
            destination: (body.destination as { kind: 'warehouse' | 'supplier' }).kind,
            supplierName: (body.destination as { supplierName?: string }).supplierName ?? null,
            lines: r.lines.map((l, i) => ({ ...l, fault: { ...l.fault, confirmed: (body.faults as Record<string, { confirmed: 'ours' | 'customer' }>)?.[l.orderItemId || String(i)]?.confirmed ?? l.fault.claimed } })),
            can: { ...NO_CAN, pickup: true, droppedAtStore: true },
          }, 'Approved');
        case 'pickup':
          if (!r.can.pickup) throw stale();
          return save(id, { ...r, status: 'courier_booked', stage: 'Pickup booked', courier: { provider: String(body.provider), trackingNumber: String(body.trackingNumber), bookedAt: now() }, pickup: { mode: 'courier', bookedBy: (body.bookedBy as 'us') || 'us' }, can: { ...NO_CAN, pickup: true, received: true } }, 'Pickup booked');
        case 'dropped-at-store':
          if (!r.can.droppedAtStore) throw stale();
          return save(id, { ...r, status: 'received', stage: 'To inspect', pickupMode: 'dropped_at_store', can: { ...NO_CAN, inspect: true } }, 'Customer dropped it at the store');
        case 'received':
          if (!r.can.received) throw stale();
          return save(id, { ...r, status: 'received', stage: 'To inspect', pickupMode: 'courier', can: { ...NO_CAN, inspect: true } }, 'Received');
        case 'pickup-failed': {
          if (!r.can.pickup) throw stale();
          const attempts = r.pickupAttempts + 1;
          return save(id, attempts >= 2
            ? { ...r, pickupAttempts: attempts, status: 'cancelled', stage: 'Cancelled', can: { ...NO_CAN } }
            : { ...r, pickupAttempts: attempts, status: 'approved', stage: 'Pickup to arrange', courier: null, can: { ...NO_CAN, pickup: true, droppedAtStore: true } }, `Pickup failed: ${String(body.note)}`);
        }
        case 'inspection':
          if (!r.can.inspect) throw stale();
          return save(id, { ...r, stage: body.passed ? 'Refund due' : 'Inspection failed', inspection: { passed: !!body.passed, notes: String(body.notes), disposition: (body.disposition as string) || null, failAction: (body.failAction as string) || null }, can: { ...NO_CAN } }, 'Inspected');
        case 'supplier-check':
          if (!r.can.supplierCheck) throw stale();
          return save(id, { ...r, inspection: { passed: null, supplierCheck: { passed: !!body.passed, notes: String(body.notes), byName: 'Demo Staff' } }, can: { ...NO_CAN } }, 'Supplier’s check saved');
        case 'claims':
          if (r.supplierClaims.length) throw stale();
          return save(id, { ...r, supplierClaims: [{ _id: `cl${Date.now()}`, status: 'open', supplierName: String(body.supplierName) }] }, 'Supplier claim opened');
        default:
          throw new ApiError('Not available in the demo.', 404);
      }
    },

    async supplier(id) { await wait(); return seen(sup(id)); },
    async supplierLocations() { await wait(); return { states: DEMO_STATES, canAdd: true }; },
    async districtPlaces(code) { await wait(); return { places: (DEMO_TOWNS[code] ?? []).map((name) => ({ name, aka: [], customerCity: demoCity(code) })), customerCity: demoCity(code) }; },
    async addSupplierPlace(body) {
      await wait(400);
      DEMO_TOWNS[body.districtCode] = [...(DEMO_TOWNS[body.districtCode] ?? []), body.name];
      return { name: body.name };
    },
    async createSupplier(body) {
      await wait(400);
      if (suppliers.some((s) => s.name.trim().toLowerCase() === body.name.trim().toLowerCase())) throw new ApiError('A supplier with this name is already saved — pick it from the list.', 409);
      const s: SupplierFull = { id: `s${supplierSeq++}`, ...fromInput(body), active: true, bankChangedAt: null, bankChangedBy: '', updatedAt: now(), can: { edit: true } };
      suppliers = [...suppliers, s];
      return seen(s);
    },
    async updateSupplier(id, body) {
      await wait(400);
      const before = sup(id);
      const moved = before.payment.method !== 'none' && (before.payment.accountNumber !== body.payment.accountNumber || before.payment.upiId !== body.payment.upiId || before.payment.method !== body.payment.method);
      const s: SupplierFull = { ...before, ...fromInput(body), updatedAt: now(), ...(moved ? { bankChangedAt: now(), bankChangedBy: 'Demo Staff' } : {}) };
      suppliers = suppliers.map((x) => (x.id === id ? s : x));
      return seen(s);
    },
    async setSupplierActive(id, active) {
      await wait();
      sup(id);
      suppliers = suppliers.map((x) => (x.id === id ? { ...x, active } : x));
    },
    async revealAccount(id) {
      await wait();
      const n = sup(id).payment.accountNumber;
      if (!n) throw new ApiError('No bank account saved.', 404);
      return n;
    },

    async enquiry(id) { await wait(); return enq(id); },
    async enquiryProducts(q) {
      await wait();
      const all = [
        { id: 'p1', name: 'Fender flares, Thar 2023', sku: 'FF-THAR-23', image: '' },
        { id: 'p2', name: 'Roof rack, Thar', sku: 'RR-THAR', image: '' },
        { id: 'p3', name: 'Seat cover set, Hilux', sku: 'SC-HLX', image: '' },
      ];
      return all.filter((p) => `${p.name} ${p.sku}`.toLowerCase().includes(q.trim().toLowerCase()));
    },
    async enquirySuppliers(q) {
      await wait();
      const t = q.trim().toLowerCase();
      return suppliers.filter((x) => x.active !== false && (!t || x.name.toLowerCase().includes(t)))
        .map((x) => ({ id: x.id, name: x.name, phone: x.phone, contactPerson: x.contactPerson }));
    },
    async createEnquiry(body) {
      await wait(500);
      if (body.formKey && madeWith.has(body.formKey)) return enquiry;
      if (body.formKey) madeWith.add(body.formKey);
      enquiry = {
        ...enquiry, id: 'e1', ref: 'EQ-0043', status: 'sent', createdAt: now(), updatedAt: now(), closedAt: null, closedByName: '', closeNote: '', chosenSupplierRow: null,
        neededBy: body.neededBy ? `${body.neededBy}T00:00:00+05:30` : null, deliverTo: body.deliverTo, notes: body.notes, showTargetPrice: body.showTargetPrice,
        items: body.items.map((i, n) => ({ id: `ni${n + 1}`, productId: i.productId, name: i.name, brand: i.brand, partNo: i.partNo, fitment: i.fitment, qty: i.qty, unit: i.unit, targetPaise: i.target ? Math.round(Number(i.target) * 100) : null, note: i.note })),
        suppliers: body.supplierIds.map((sid, n) => ({ id: `nr${n + 1}`, supplierId: sid, name: suppliers.find((x) => x.id === sid)?.name ?? 'Supplier', phone: suppliers.find((x) => x.id === sid)?.phone ?? '', sentAt: null, repliedAt: null, note: '', quotes: [] })),
        best: {},
      };
      return enquiry;
    },
    async updateEnquiry(id, body) {
      await wait(500);
      const e = enq(id);
      if (e.status === 'closed') throw new ApiError('This enquiry is closed — reopen it first.', 409);
      if (body.updatedAt !== e.updatedAt) throw new ApiError('Someone else changed this enquiry just now — reload it to see their changes.', 409);
      const keptItems = new Set(body.items.map((i) => i.id).filter(Boolean));
      enquiry = {
        ...e, updatedAt: now(),
        neededBy: body.neededBy ? `${body.neededBy}T00:00:00+05:30` : null, deliverTo: body.deliverTo, notes: body.notes, showTargetPrice: body.showTargetPrice,
        items: body.items.map((i, n) => ({ ...(e.items.find((x) => x.id === i.id) ?? {}), id: i.id ?? `ni${Date.now()}${n}`, productId: i.productId, name: i.name, brand: i.brand, partNo: i.partNo, fitment: i.fitment, qty: i.qty, unit: i.unit, targetPaise: i.target ? Math.round(Number(i.target) * 100) : null, note: i.note })),
        suppliers: body.supplierIds.map((sid, n) => {
          const old = e.suppliers.find((r) => r.supplierId === sid);
          if (old) return { ...old, quotes: old.quotes.filter((q) => keptItems.has(q.itemId)) };
          return { id: `nr${Date.now()}${n}`, supplierId: sid, name: suppliers.find((x) => x.id === sid)?.name ?? 'Supplier', phone: suppliers.find((x) => x.id === sid)?.phone ?? '', sentAt: null, repliedAt: null, note: '', quotes: [] };
        }),
      };
      return enquiry;
    },
    async addEnquiryPhotos(id, itemId, photos) {
      await wait();
      const e = enq(id);
      if (e.status === 'closed') throw new ApiError('This enquiry is closed — reopen it first.', 409);
      const have = e.items.find((i) => i.id === itemId)?.photos ?? [];
      if (have.length + photos.length > 3) throw new ApiError('An item can have 3 photos.', 400);
      const more = photos.map((p, n) => ({ id: `ph${Date.now()}-${n}`, name: p.name || 'photo.jpg', contentType: p.mimeType }));
      enquiry = { ...e, updatedAt: now(), items: e.items.map((i) => (i.id === itemId ? { ...i, photos: [...have, ...more] } : i)) };
      return enquiry;
    },
    async removeEnquiryPhoto(id, photoId) {
      await wait();
      const e = enq(id);
      if (e.status === 'closed') throw new ApiError('This enquiry is closed — reopen it first.', 409);
      enquiry = { ...e, updatedAt: now(), items: e.items.map((i) => ({ ...i, photos: i.photos?.filter((p) => p.id !== photoId) })) };
      return enquiry;
    },
    async markEnquirySent(id, rowId) {
      await wait();
      const e = enq(id);
      enquiry = { ...e, suppliers: e.suppliers.map((s) => (s.id === rowId && !s.sentAt ? { ...s, sentAt: now() } : s)) };
      return enquiry;
    },
    async closeEnquiry(id, input) {
      await wait(400);
      const e = enq(id);
      if (e.status === 'closed') throw new ApiError('This enquiry is already closed.', 409);
      enquiry = { ...e, status: 'closed', closedAt: now(), closedByName: 'Demo Staff', closeNote: input.note, chosenSupplierRow: input.chosenRowId };
      return enquiry;
    },
    async saveEnquiryQuote(id, rowId, body) {
      await wait(350);
      const e = enq(id);
      if (e.status === 'closed') throw new ApiError('This enquiry is closed — reopen it first.', 409);
      if (!e.suppliers.some((r) => r.id === rowId)) throw new ApiError('That supplier is not on this enquiry.', 404);
      // The demo plays the server: rupees text → paise, by digits.
      const quotes = body.quotes.flatMap((q) => {
        const t = q.unitPrice.replace(/[₹,\s]/g, '');
        if (t && !/^\d+(\.\d{1,2})?$/.test(t)) throw new ApiError('Enter an amount in rupees, e.g. 1250 or 1250.50.', 400);
        const [whole, frac = ''] = t.split('.');
        const unitPaise = t ? Number(whole) * 100 + Number(frac.padEnd(2, '0')) : null;
        const dispatchDays = q.dispatchDays === '' ? null : Number(q.dispatchDays);
        return unitPaise == null && !q.available && dispatchDays == null && !q.note ? [] : [{
          itemId: q.itemId, unitPaise, gstRate: q.gstRate === '' ? null : q.gstRate, gstIncluded: q.gstIncluded, available: q.available, dispatchDays, note: q.note,
        }];
      });
      const replied = quotes.length > 0 || !!body.note;
      enquiry = {
        ...e, status: 'replied',
        suppliers: e.suppliers.map((r) => (r.id === rowId
          ? { ...r, quotes, note: body.note, repliedAt: replied ? (r.repliedAt ?? now()) : null, repliedVia: replied ? 'staff' as const : '' as const, sentAt: r.sentAt ?? (replied ? now() : null) }
          : r)),
      };
      enquiry = { ...enquiry, status: enquiry.suppliers.some((r) => r.repliedAt) ? 'replied' : 'sent' };
      return enquiry;
    },
    async reopenEnquiry(id) {
      await wait(400);
      const e = enq(id);
      enquiry = { ...e, status: e.suppliers.some((s) => s.repliedAt) ? 'replied' : 'sent', closedAt: null, closedByName: '', closeNote: '', chosenSupplierRow: null };
      return enquiry;
    },
  };
}
