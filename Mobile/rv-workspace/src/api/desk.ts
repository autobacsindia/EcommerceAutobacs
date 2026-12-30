/**
 * More of the RV web staff panel, through its own endpoints (nothing new on the
 * server), called with the app's Bearer login:
 *
 *   Packing & dispatch  POST /staff/work/orders/:id/ship          multipart photo[] (1–20), itemIds, courier*, trackingNumber  (procurement: from the supplier)
 *                       POST /staff/work/orders/:id/dispatch-own  multipart courier*, trackingNumber, itemIds, photo[]?      (procurement: our warehouse)
 *                       PUT  /staff/work/orders/:id/parcels/:sid  multipart courier*, trackingNumber, photo[]?, removePhotoIds (correct a parcel in transit)
 *                       GET  /orders/tracking/carriers            the delivery-partner list
 *                       GET  /payment-requests/order/:id          supplier balances that hold items back (read only)
 *   GST invoices        GET  /gst-invoices/pending?show=missing|unsent, GET /gst-invoices/orders/:id(+/file),
 *                       POST /gst-invoices/orders/:id/send { expectedSends, confirmResend }   (accounts, admin)
 *                       POST /gst-invoices/orders/:id  multipart: invoice (PDF), number, date, replace?, version?, note?
 *   Handover            GET  /staff/departures(+/mine, /people, /:id, /:id/work), POST { userId, resignedOn, lastDay, reason, successorId },
 *                       PATCH /:id { rev, note, responsibilities } or { rev, lastDay, resignedOn, reason, successorId },
 *                       POST /:id/cancel, POST /:id/handover
 *   Extra received      GET  /staff/extra-received?from&to&cursor (read only; accounts, marketing, admin)
 *   Delivery fees       GET/PUT /staff/delivery-fees (rates only; procurement, admin)
 *
 * The server checks every request and decides who may (a 403 / 409 is shown as
 * it said). Amounts are the server's; nothing here adds or works out money.
 * Writes return the record as it now is, and the screens show only that.
 */
import type { ExtraCharge, ExtraReceived } from './queues';
import type { Http } from './http';
import type { Frame, WorkOrder } from './types';
import { withPhoto } from './tasks';
import { partnerOptions, type DeliveryPartnerOption, type SupplierDealHold } from '../lib/dispatch';

const enc = encodeURIComponent;

function withQuery(base: string, params: Record<string, string | null | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v);
  const s = qs.toString();
  return s ? `${base}?${s}` : base;
}

// ── dispatch ─────────────────────────────────────────────────────────────────

export type DispatchInput = {
  itemIds: string[];
  /** One supplier's part of an item bought from several suppliers. */
  partId?: string;
  /** [field, value] pairs from lib/dispatch partnerFields. */
  partner: [string, string][];
  trackingNumber: string;
  photos: Frame[];
};

export type ParcelFix = {
  partner: [string, string][];
  trackingNumber: string;
  photos: Frame[];
  removePhotoIds: string[];
};

// ── GST invoices ─────────────────────────────────────────────────────────────

export type GstShow = 'missing' | 'unsent';
export type GstPendingRow = {
  orderId: string; orderRef: string; status: string; customer: string; total: number | null;
  placedAt: string; dispatchedAt: string | null; number: string;
  /** Uploaded invoices only (the "unsent" tab): where the email to the customer stands. */
  sendCount?: number; sending?: boolean; lastSendFailed?: boolean; sendError?: string | null; hasEmail?: boolean;
};
export type GstPendingPage = { orders: GstPendingRow[]; nextCursor: string | null; summary?: { count: number; capped: boolean } };

export type GstInvoiceState = {
  orderId: string;
  orderRef: string;
  status: string;
  dispatched: boolean;
  customerEmail: string;
  uploaded: boolean;
  number: string;
  date: string;
  fileName: string;
  version: number;
  uploadedByName: string;
  uploadedAt: string | null;
  sendCount: number;
  sentCount: number;
  sending: boolean;
  lastSendFailed: boolean;
  sendError?: string | null;
  lastSentAt: string | null;
  lastSentTo: string;
  sentFileIsOld: boolean;
  history: { at: string; byName: string; action: string; number: string; date: string; version: number | null; note: string }[];
};

// ── handover ─────────────────────────────────────────────────────────────────

export type DepartureStatus = 'open' | 'left' | 'cancelled';
export type Departure = {
  id: string;
  user: { id: string; name: string };
  team: string;
  teamLabel: string;
  lastDay: string;
  resignedOn?: string;
  daysLeft: number;
  status: DepartureStatus;
  successor: { id: string; name: string } | null;
  rev: number;
  createdAt: string;
  /** Sent only to HR, admins and the head. */
  reason?: string;
  createdByName?: string;
  cancelledByName?: string;
  cancelledAt?: string;
  note?: string;
  responsibilities?: string;
  noteByName?: string;
  noteAt?: string | null;
  mine?: 'leaving' | 'taking_over';
  can: { manage: boolean; writeNote: boolean; handover?: boolean };
};
/** Someone HR or an admin may record as leaving, or name to take over. */
export type RecordablePerson = { id: string; name: string; team: string; teamLabel: string };
export type DepartureInput = { resignedOn: string; lastDay: string; reason: string; successorId: string };
export type DeparturePage = { departures: Departure[]; nextCursor: string | null; canRecord: boolean };
export type WorkItem = { id: string; label: string; status?: string };
export type HandoverMove = {
  id: string; kind: 'task' | 'lead' | 'quotation' | 'lesson'; label: string; fromName: string; toName: string; byName: string;
  state: 'pending' | 'moved' | 'failed'; error: string; at: string;
};
export type HandoverWork = {
  work: { tasks: WorkItem[]; leads: WorkItem[]; quotations: WorkItem[]; lessons: WorkItem[]; orders: WorkItem[] };
  goesTo: { id: string; name: string } | null;
  canStart: boolean;
  moves: HandoverMove[];
};

// ── extra payments received ──────────────────────────────────────────────────

export type ReceivedRow = {
  id: string;
  orderId: string;
  orderNumber: string;
  customer: { name: string; city?: string };
  amount: number;
  reason: string;
  status: string;
  statusLabel: string;
  requestedBy: string;
  requestedAt: string;
  originalTotal: number;
  newTotal: number;
  /** Voided / refunded entries are listed but not counted in the totals. */
  counted: boolean;
  received?: ExtraReceived | null;
  paidVia?: ExtraCharge['paidVia'];
  rev?: number;
  can?: ExtraCharge['can'];
  voided?: { by: string; at: string | null; reason: string } | null;
};
export type ReceivedTotals = { entries: number; orders: number; originalTotal: number; extraReceived: number; extraGst: number; newTotal: number };
export type ReceivedPage = { entries: ReceivedRow[]; nextCursor: string | null; totals: ReceivedTotals | null };

// ── delivery fees ────────────────────────────────────────────────────────────

export type RateCard = {
  chargeAtCheckout: boolean;
  volumetricDivisor: number;
  courier: { maxKg: number; slabKg: number; slabRate: number };
  freight: { minimum: number; docket: number; otherCharges: number; fuel: number; hamaliPerKg: number };
  packing: { small: number; medium: number; large: number; xl: number };
  remoteAreaFee: number;
  paymentFeePercent: number;
  paymentFeeGstPercent: number;
  paymentFeeMax: number;
  xlBox: { weightKg: number; lengthCm: number; breadthCm: number; heightCm: number };
  gstOnFees: { enabled: boolean; percent: number };
  origin: { label: string; pin: string; lat: number; lng: number };
  distanceBands: { upToKm: number | null; ratePerKg: number; slabRate?: number | null }[];
  updatedAt: string | null;
  remotePinCount: number;
  pinLocationCount: number;
};

// ── paths (pure, tested) ─────────────────────────────────────────────────────

export const deskPaths = {
  ship: (orderId: string) => `/staff/work/orders/${enc(orderId)}/ship`,
  dispatchOwn: (orderId: string) => `/staff/work/orders/${enc(orderId)}/dispatch-own`,
  parcel: (orderId: string, shipmentId: string) => `/staff/work/orders/${enc(orderId)}/parcels/${enc(shipmentId)}`,
  supplierHolds: (orderId: string) => `/payment-requests/order/${enc(orderId)}`,
  gstPending: (show: GstShow, cursor?: string | null) => withQuery('/gst-invoices/pending', { show, cursor }),
  gstInvoice: (orderId: string) => `/gst-invoices/orders/${enc(orderId)}`,
  departures: (cursor?: string | null) => withQuery('/staff/departures', { cursor }),
  departure: (id: string) => `/staff/departures/${enc(id)}`,
  extraReceived: (o: { from?: string; to?: string; cursor?: string | null }) =>
    withQuery('/staff/extra-received', { from: o.from, to: o.to, cursor: o.cursor }),
  extraReceipt: (extraId: string) => `/api/v1/staff/extra-charges/${enc(extraId)}/receipt`,
  receivedProof: (extraId: string, fileId: string) => `/api/v1/staff/extra-charges/${enc(extraId)}/proof/${enc(fileId)}`,
};

/** The multipart fields of a dispatch, in order (photos are appended separately). Pure, tested. */
export function dispatchFields(input: Omit<DispatchInput, 'photos'>, kind: 'ship' | 'own'): [string, string][] {
  const out: [string, string][] = [['itemIds', JSON.stringify(input.itemIds)], ...(input.partId ? [['partId', input.partId] as [string, string]] : []), ...input.partner];
  const tracking = input.trackingNumber.trim();
  // The warehouse form requires tracking (the server refuses a blank); the supplier one sends it only if known.
  if (tracking || kind === 'own') out.push(['trackingNumber', tracking]);
  return out;
}

/** The fields of a parcel correction: no partner chosen clears the courier, as RV web does. Pure, tested. */
export function parcelFixFields(fix: Omit<ParcelFix, 'photos'>): [string, string][] {
  const out: [string, string][] = fix.partner.length ? [...fix.partner] : [['courierName', '']];
  out.push(['trackingNumber', fix.trackingNumber.trim()]);
  if (fix.removePhotoIds.length) out.push(['removePhotoIds', JSON.stringify(fix.removePhotoIds)]);
  return out;
}

// ── API ──────────────────────────────────────────────────────────────────────

export interface DeskApi {
  carriers(): Promise<DeliveryPartnerOption[]>;
  /** Supplier deals on this order (to show which items wait for a supplier balance). */
  supplierHolds(orderId: string): Promise<SupplierDealHold[]>;
  ship(orderId: string, input: DispatchInput): Promise<WorkOrder>;
  dispatchOwn(orderId: string, input: DispatchInput): Promise<WorkOrder>;
  editParcel(orderId: string, shipmentId: string, fix: ParcelFix): Promise<WorkOrder>;
  /** A PDF proof (parcel or payment screenshot), downloaded with the Bearer header; returns its local uri. */
  downloadFile(path: string, fileName: string): Promise<string>;

  gstPending(show: GstShow, cursor?: string | null): Promise<GstPendingPage>;
  gstInvoice(orderId: string): Promise<GstInvoiceState>;
  gstSend(orderId: string, input: { expectedSends: number; confirmResend: boolean }): Promise<{ invoice: GstInvoiceState; duplicate?: boolean }>;
  gstPdf(orderId: string, number: string): Promise<string>;
  /** Upload the PDF, or replace / correct it (multipart `invoice`; `fields` from lib/gstInvoice gstUploadFields). */
  gstUpload(orderId: string, fields: [string, string][], file: Frame | null): Promise<GstInvoiceState>;

  departures(cursor?: string | null): Promise<DeparturePage>;
  myHandovers(): Promise<Departure[]>;
  departure(id: string): Promise<Departure>;
  handoverWork(id: string): Promise<HandoverWork>;
  saveHandoverNote(d: Pick<Departure, 'id' | 'rev'>, input: { note: string; responsibilities: string }): Promise<Departure>;
  /** Only for people the list says `canRecord`; anyone else gets a 403. */
  recordablePeople(): Promise<RecordablePerson[]>;
  /** The same person, dates and all again returns the same record (a retry is one record). */
  recordDeparture(userId: string, input: DepartureInput): Promise<Departure>;
  updateDeparture(d: Pick<Departure, 'id' | 'rev'>, input: DepartureInput): Promise<Departure>;
  cancelDeparture(id: string): Promise<Departure>;
  startHandover(id: string): Promise<HandoverWork & { result: { moved: number; failed: number } }>;

  extraReceived(o: { from?: string; to?: string; cursor?: string | null }): Promise<ReceivedPage>;

  deliveryFees(): Promise<RateCard>;
  saveDeliveryFees(body: Record<string, unknown>): Promise<RateCard>;
}

export type DeskDeps = {
  http: Http;
  /** Ends in /api/v1. */
  baseUrl: string;
  downloadPdf: (url: string, headers: Record<string, string>, fileName: string) => Promise<string>;
  isWeb?: boolean;
};

const safeName = (s: string) => s.replace(/[^\w.-]+/g, '-').slice(0, 80) || 'file';

export function createDeskApi({ http, baseUrl, downloadPdf, isWeb = false }: DeskDeps): DeskApi {
  async function form(fields: [string, string][], photos: Frame[]): Promise<FormData> {
    const f = new FormData();
    for (const [k, v] of fields) f.append(k, v);
    for (let i = 0; i < photos.length; i++) await withPhoto(f, photos[i], isWeb, 'photo', i + 1);
    return f;
  }
  /** `/api/v1/…` file paths are on the API host; `baseUrl` already ends in /api/v1. */
  const absolute = (path: string) => (/^https?:\/\//i.test(path) ? path : `${baseUrl.replace(/\/api\/v\d+\/?$/, '')}${path.startsWith('/') ? '' : '/'}${path}`);
  const D = '/staff/departures';
  return {
    carriers: async () => partnerOptions((await http.get<{ carriers?: DeliveryPartnerOption[] }>('/orders/tracking/carriers')).carriers),
    supplierHolds: async (orderId) => {
      const r = await http.get<{ deals?: SupplierDealHold[] }>(deskPaths.supplierHolds(orderId));
      return (r.deals ?? []).map((d) => ({ itemIds: d.itemIds ?? [], fullyPaid: d.fullyPaid === true }));
    },
    ship: async (orderId, input) =>
      (await http.upload<{ order: WorkOrder }>(deskPaths.ship(orderId), await form(dispatchFields(input, 'ship'), input.photos))).order,
    dispatchOwn: async (orderId, input) =>
      (await http.upload<{ order: WorkOrder }>(deskPaths.dispatchOwn(orderId), await form(dispatchFields(input, 'own'), input.photos))).order,
    editParcel: async (orderId, shipmentId, fix) =>
      (await http.upload<{ order: WorkOrder }>(deskPaths.parcel(orderId, shipmentId), await form(parcelFixFields(fix), fix.photos), 'PUT')).order,
    downloadFile: async (path, fileName) => downloadPdf(absolute(path), await http.authHeader(), safeName(fileName)),

    gstPending: (show, cursor) => http.get<GstPendingPage>(deskPaths.gstPending(show, cursor)),
    gstInvoice: async (orderId) => (await http.get<{ invoice: GstInvoiceState }>(deskPaths.gstInvoice(orderId))).invoice,
    gstSend: (orderId, { expectedSends, confirmResend }) =>
      http.post<{ invoice: GstInvoiceState; duplicate?: boolean }>(`${deskPaths.gstInvoice(orderId)}/send`, { expectedSends, confirmResend }),
    async gstUpload(orderId, fields, file) {
      const f = new FormData();
      for (const [k, v] of fields) f.append(k, v);
      await withPhoto(f, file, isWeb, 'invoice');
      return (await http.upload<{ invoice: GstInvoiceState }>(deskPaths.gstInvoice(orderId), f)).invoice;
    },
    gstPdf: async (orderId, number) =>
      downloadPdf(`${baseUrl}${deskPaths.gstInvoice(orderId)}/file`, await http.authHeader(), `${safeName(number || 'gst-invoice')}.pdf`),

    departures: (cursor) => http.get<DeparturePage>(deskPaths.departures(cursor)),
    myHandovers: async () => (await http.get<{ departures: Departure[] }>(`${D}/mine`)).departures,
    departure: async (id) => (await http.get<{ departure: Departure }>(deskPaths.departure(id))).departure,
    handoverWork: (id) => http.get<HandoverWork>(`${deskPaths.departure(id)}/work`),
    saveHandoverNote: async (d, { note, responsibilities }) =>
      (await http.patch<{ departure: Departure }>(deskPaths.departure(d.id), { rev: d.rev, note, responsibilities })).departure,
    recordablePeople: async () => (await http.get<{ people: RecordablePerson[] }>(`${D}/people`)).people,
    recordDeparture: async (userId, input) => (await http.post<{ departure: Departure }>(D, { userId, ...input })).departure,
    // RV web leaves an unknown resignation date out rather than sending it empty.
    updateDeparture: async (d, { resignedOn, ...rest }) =>
      (await http.patch<{ departure: Departure }>(deskPaths.departure(d.id), { rev: d.rev, ...rest, ...(resignedOn ? { resignedOn } : {}) })).departure,
    cancelDeparture: async (id) => (await http.post<{ departure: Departure }>(`${deskPaths.departure(id)}/cancel`, {})).departure,
    startHandover: (id) => http.post<HandoverWork & { result: { moved: number; failed: number } }>(`${deskPaths.departure(id)}/handover`, {}),

    extraReceived: (o) => http.get<ReceivedPage>(deskPaths.extraReceived(o)),

    deliveryFees: async () => (await http.get<{ config: RateCard }>('/staff/delivery-fees')).config,
    saveDeliveryFees: async (body) => (await http.put<{ config: RateCard }>('/staff/delivery-fees', body)).config,
  };
}
