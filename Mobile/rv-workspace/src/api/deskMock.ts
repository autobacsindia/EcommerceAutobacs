/**
 * Demo data for dispatch, GST invoices, handover, extra payments received and
 * delivery fees (EXPO_PUBLIC_WS_MOCK=1): made up, in memory, nothing sent
 * anywhere. Amounts are fixed demo figures, never worked out here.
 */
import { ApiError } from './http';
import type { DeskApi, Departure, RecordablePerson, GstInvoiceState, HandoverWork, RateCard } from './desk';
import type { WorkOrder } from './types';
import { mockWorkOrder, setMockWorkOrder } from './mock';

const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const day = (offsetDays: number) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

const DEMO_PHOTO = 'https://placehold.co/400x400/png?text=Parcel';

let gst: GstInvoiceState = {
  orderId: 'o2', orderRef: 'AB-24112', status: 'shipped', dispatched: true, customerEmail: 'fatima@example.test',
  uploaded: true, number: 'INV/26-27/0412', date: day(-1), fileName: 'INV-0412.pdf', version: 1,
  uploadedByName: 'Demo Accounts', uploadedAt: ago(20), sendCount: 0, sentCount: 0, sending: false, lastSendFailed: false,
  sendError: null, lastSentAt: null, lastSentTo: '', sentFileIsOld: false,
  history: [{ at: ago(20), byName: 'Demo Accounts', action: 'uploaded', number: 'INV/26-27/0412', date: day(-1), version: 1, note: '' }],
};

let departure: Departure = {
  id: 'd1', user: { id: 'u9', name: 'Kiran Das' }, team: 'procurement', teamLabel: 'Procurement', lastDay: day(3), resignedOn: day(-27),
  daysLeft: 3, status: 'open', successor: { id: 'u-me', name: 'Demo Staff' }, rev: 2, createdAt: ago(27 * 24),
  createdByName: 'Demo HR', note: 'Om Auto Parts orders go through Mr. Shah. Thar fender flares are with Speedline, due Friday.',
  responsibilities: 'Daily stock checks, supplier follow-up, dispatch photos.', noteByName: 'Kiran Das', noteAt: ago(30),
  mine: 'taking_over', can: { manage: true, writeNote: true, handover: false },
};

const people: RecordablePerson[] = [
  { id: 'u9', name: 'Kiran Das', team: 'procurement', teamLabel: 'Procurement' }, { id: 'u-me', name: 'Demo Staff', team: 'procurement', teamLabel: 'Procurement' },
  { id: 'u7', name: 'Asha Nair', team: 'operations', teamLabel: 'Operations' },
];
let recorded: Departure[] = [];
const successorOf = (id: string) => { const p = people.find((x) => x.id === id); return p ? { id: p.id, name: p.name } : null; };
const checkDays = (resignedOn: string, lastDay: string) => { if (resignedOn && lastDay < resignedOn) throw new ApiError('The last day cannot be before the resignation date.', 400); };

const work: HandoverWork = {
  work: {
    tasks: [{ id: 't1', label: 'T-221 Follow up Speedline flares', status: 'in_progress' }],
    leads: [], quotations: [], lessons: [],
    orders: [{ id: 'o1', label: 'AB-24117 · Arjun Menon' }],
  },
  goesTo: { id: 'u-me', name: 'Demo Staff' }, canStart: true, moves: [],
};

const rates: RateCard = {
  chargeAtCheckout: true, volumetricDivisor: 4500,
  courier: { maxKg: 10, slabKg: 0.5, slabRate: 60 },
  freight: { minimum: 450, docket: 100, otherCharges: 0, fuel: 50, hamaliPerKg: 1 },
  packing: { small: 40, medium: 80, large: 350, xl: 1800 },
  remoteAreaFee: 150, paymentFeePercent: 2, paymentFeeGstPercent: 18, paymentFeeMax: 0,
  xlBox: { weightKg: 60, lengthCm: 208, breadthCm: 70, heightCm: 85 },
  gstOnFees: { enabled: true, percent: 18 },
  origin: { label: 'Delhi', pin: '110001', lat: 28.6139, lng: 77.209 },
  distanceBands: [{ upToKm: 500, ratePerKg: 12, slabRate: 50 }, { upToKm: null, ratePerKg: 16, slabRate: null }],
  updatedAt: ago(48), remotePinCount: 312, pinLocationCount: 19000,
};

/** The demo order after a dispatch: its lines shipped, one parcel with the proof. */
function shipped(order: WorkOrder, itemIds: string[], courier: string, tracking: string, photos: number): WorkOrder {
  const lines = order.lines.map((l) => (itemIds.includes(l.itemId) ? { ...l, stage: 'shipped' as const, stageLabel: 'Shipped', actions: [], unshipped: 0 } : l));
  return {
    ...order,
    lines,
    canShip: lines.some((l) => l.actions?.includes('ship')),
    canDispatchOwn: lines.some((l) => l.actions?.includes('dispatch_own')),
    parcels: [...order.parcels, {
      id: `p${order.parcels.length + 1}`, sequence: order.parcels.length + 1, status: 'shipped', courier, trackingNumber: tracking,
      shippedAt: new Date().toISOString(), deliveredAt: null, canEdit: true,
      items: lines.filter((l) => itemIds.includes(l.itemId)).map((l) => ({ name: l.name, quantity: l.quantity })),
      photos: Array.from({ length: photos }, (_, i) => ({ id: `ph${i}`, url: DEMO_PHOTO, contentType: 'image/png', name: '' })),
    }],
  };
}

export function createMockDeskApi(): DeskApi {
  return {
    async carriers() {
      await wait();
      return [
        { code: 'DELHIVERY', name: 'Delhivery', deliveryPartner: true },
        { code: 'DTDC', name: 'DTDC', deliveryPartner: true },
        { code: 'TRACKON', name: 'Trackon', deliveryPartner: true },
        { code: 'OTHER', name: 'Other courier', custom: true, deliveryPartner: true },
      ];
    },
    async supplierHolds() { await wait(); return []; },
    async ship(orderId, input) {
      await wait(600);
      const name = input.partner.find(([k]) => k === 'courierName')?.[1] ?? '';
      const next = shipped(mockWorkOrder(orderId), input.itemIds, name, input.trackingNumber, input.photos.length);
      setMockWorkOrder(next);
      return next;
    },
    async dispatchOwn(orderId, input) {
      await wait(600);
      const name = input.partner.find(([k]) => k === 'courierName')?.[1] ?? '';
      const next = shipped(mockWorkOrder(orderId), input.itemIds, name, input.trackingNumber, input.photos.length);
      setMockWorkOrder(next);
      return next;
    },
    async editParcel(orderId) { await wait(400); return mockWorkOrder(orderId); },
    async downloadFile() { await wait(); throw new ApiError('Files open on the phone (demo data has none).', 400); },

    async gstPending(show) {
      await wait();
      return show === 'missing'
        ? { nextCursor: null, summary: { count: 1, capped: false }, orders: [{ orderId: 'o2', orderRef: 'AB-24112', status: 'shipped', customer: 'Fatima Khan', total: 6250, placedAt: ago(28), dispatchedAt: ago(20), number: '' }] }
        : { nextCursor: null, summary: { count: 1, capped: false }, orders: [{ orderId: 'o2', orderRef: 'AB-24112', status: 'shipped', customer: 'Fatima Khan', total: 6250, placedAt: ago(28), dispatchedAt: ago(20), number: gst.number, sendCount: gst.sendCount, sending: false, lastSendFailed: true, sendError: 'the email service was down', hasEmail: true }] };
    },
    async gstInvoice() { await wait(); return gst; },
    async gstUpload(_orderId, fields, file) {
      await wait(600);
      const f = Object.fromEntries(fields);
      if (gst.uploaded && f.version && Number(f.version) !== gst.version) throw new Error('Someone has just changed this invoice. Refresh to see the latest, then try again.');
      const version = gst.uploaded ? gst.version + (file ? 1 : 0) : 1;
      gst = {
        ...gst, uploaded: true, number: f.number, date: f.date, version, uploadedByName: 'Demo Staff', uploadedAt: new Date().toISOString(),
        sentFileIsOld: gst.sentCount > 0 && !!file,
        history: [{ at: new Date().toISOString(), byName: 'Demo Staff', action: !gst.uploaded ? 'uploaded' : file ? 'replaced' : 'details_changed', number: f.number, date: f.date, version, note: f.note ?? '' }, ...gst.history],
      };
      return gst;
    },
    async gstSend(_orderId, { expectedSends }) {
      await wait(500);
      if (gst.sendCount > expectedSends) return { invoice: gst, duplicate: true };
      gst = {
        ...gst, sendCount: gst.sendCount + 1, sentCount: gst.sentCount + 1, lastSentAt: new Date().toISOString(), lastSentTo: gst.customerEmail,
        history: [{ at: new Date().toISOString(), byName: 'Demo Staff', action: 'sent', number: gst.number, date: gst.date, version: 1, note: gst.customerEmail }, ...gst.history],
      };
      return { invoice: gst };
    },
    async gstPdf() { await wait(); throw new ApiError('PDFs open on the phone (demo data has none).', 400); },

    async departures() { await wait(); return { departures: [...recorded, departure], nextCursor: null, canRecord: true }; },
    async myHandovers() { await wait(); return [departure]; },
    async departure(id) {
      await wait();
      const made = recorded.find((r) => r.id === id);
      if (made) return made;
      if (id !== departure.id) throw new ApiError('This isn’t available.', 404);
      return departure;
    },
    async handoverWork() { await wait(); return work; },
    async saveHandoverNote(d, { note, responsibilities }) {
      await wait(400);
      if (d.rev !== departure.rev) throw new ApiError('Someone else saved this a moment ago. Refresh and try again.', 409);
      departure = { ...departure, note, responsibilities, rev: departure.rev + 1, noteByName: 'Demo Staff', noteAt: new Date().toISOString() };
      return departure;
    },
    async recordablePeople() { await wait(); return people; },
    async recordDeparture(userId, input) {
      await wait(400);
      checkDays(input.resignedOn, input.lastDay);
      const who = people.find((p) => p.id === userId);
      if (!who) throw new ApiError('Choose who is leaving.', 400);
      const open = [departure, ...recorded].find((r) => r.user.id === userId && r.status === 'open');
      if (open?.lastDay === input.lastDay && open.resignedOn === input.resignedOn) return open;
      if (open) throw new ApiError(`${who.name} already has an open record.`, 409);
      const made: Departure = {
        id: `d${recorded.length + 2}`, user: { id: who.id, name: who.name }, team: who.team, teamLabel: who.teamLabel, resignedOn: input.resignedOn, lastDay: input.lastDay, reason: input.reason,
        daysLeft: Math.round((Date.parse(input.lastDay) - Date.parse(day(0))) / 86_400_000), status: 'open', successor: successorOf(input.successorId), rev: 1, createdAt: new Date().toISOString(),
        createdByName: 'Demo Staff', note: '', responsibilities: '', can: { manage: true, writeNote: false, handover: false },
      };
      recorded = [made, ...recorded];
      return made;
    },
    async updateDeparture(d, input) {
      await wait(400);
      const old = [departure, ...recorded].find((r) => r.id === d.id);
      if (!old) throw new ApiError('This isn’t available.', 404);
      if (d.rev !== old.rev) throw new ApiError('Someone else saved this a moment ago. Refresh and try again.', 409);
      checkDays(input.resignedOn, input.lastDay);
      const next: Departure = { ...old, resignedOn: input.resignedOn, lastDay: input.lastDay, reason: input.reason, successor: successorOf(input.successorId), rev: old.rev + 1 };
      if (old.id === departure.id) departure = next; else recorded = recorded.map((r) => (r.id === next.id ? next : r));
      return next;
    },
    async cancelDeparture() { await wait(); departure = { ...departure, status: 'cancelled', rev: departure.rev + 1 }; return departure; },
    async startHandover() { await wait(); return { ...work, result: { moved: 0, failed: 0 } }; },

    async extraReceived() {
      await wait();
      return {
        nextCursor: null,
        totals: { entries: 2, orders: 2, originalTotal: 82600, extraReceived: 4300, extraGst: 305, newTotal: 86900 },
        entries: [
          {
            id: 'x7', orderId: 'o1', orderNumber: 'AB-24117', customer: { name: 'Arjun Menon' }, amount: 2000, reason: 'Price went up at the supplier; customer paid the difference on UPI.',
            status: 'paid', statusLabel: 'Received outside the website', requestedBy: 'Demo Marketing Head', requestedAt: ago(30),
            originalTotal: 18400, newTotal: 20400, counted: true,
            received: { on: day(-1), reference: 'UPI 4471', purposeLabel: 'Price change', gst: 305, proof: [{ id: 'f1', name: 'upi.png', contentType: 'image/png' }] },
          },
          {
            id: 'x8', orderId: 'o9', orderNumber: 'AB-24090', customer: { name: 'Shree Motors' }, amount: 2300, reason: 'Packing crate for the body kit.',
            status: 'paid', statusLabel: 'Received outside the website', requestedBy: 'Demo Marketing Head', requestedAt: ago(80),
            originalTotal: 64200, newTotal: 66500, counted: true,
            received: { on: day(-4), reference: 'NEFT 0091', purposeLabel: 'Packing charge', gst: 0, proof: [] },
          },
        ],
      };
    },

    async deliveryFees() { await wait(); return rates; },
    async saveDeliveryFees() { await wait(500); return { ...rates, updatedAt: new Date().toISOString() }; },
  };
}
