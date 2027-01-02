/**
 * Procurement / accounts / operations / marketing-head pages of the RV web staff
 * panel, through the SAME endpoints RV web calls (nothing new on the server):
 *
 *   Approvals tab  GET  /approvals/summary                         the kinds this person may decide, with counts
 *   Couriers       GET  /courier-partners?status&after              partners + what each is owed (`totals`)
 *                  GET  /courier-partners/:id                       one partner (the edit form reads it fresh)
 *                  POST /courier-partners · PUT /courier-partners/:id   add / edit (`reason` on an edit)
 *                  POST /courier-partners/:id/active { active }     hide / bring back (never a delete)
 *                  POST /courier-partners/:id/qr   multipart qr, reason   their payment QR picture
 *                  GET  /courier-partners/:id/qr                    the saved QR (with the app's login)
 *                  GET  /courier-partners/payments?tab&partner&cursor   courier payments, newest first
 *                  POST /courier-partners/:id/payments  multipart amount, description, clientId, bill[]
 *                  POST /courier-partners/expenses · PUT /courier-partners/expenses/:id  multipart (lib/courierExpense), bill[], proof[]
 *                  GET  /payment-requests/order-lookup?q            orders an expense can be linked to
 *   Installers     GET  /installers/admin?limit&status&q&cursor     the installer map's list
 *                  GET  /installers/admin/:id                       one, for editing
 *                  POST /installers/admin/lookup { place }          pasted Google link / address → pin + address
 *                  POST /installers/admin · PUT /installers/admin/:id   add / save (no `seo`: kept as it is)
 *                  DELETE /installers/admin/:id                     admin only
 *   Installer needed  GET /staff/order-installers?status&q&cursor     operations' list of orders to find one for
 *                  GET · POST /staff/order-installers/:orderId        the card on an order · mark it
 *                  PUT …/note · POST …/remove · PUT …/details         change the note · take it off · who was found
 *                  POST /uploads/signature { folder: 'installers' } where a photo goes (operations may)
 *
 * Who may do what is the server's: every list and write is checked there again.
 */
import type { Http } from './http';
import type { PayDetail } from './payDesk';
import type { Frame } from './types';
import type { ImageUploadCreds } from '../files/imageUpload';
import { withPhoto } from './tasks';
import type { ApprovalSummary } from '../lib/approvals';
import type { CourierInput, CourierPartner, CourierStatusFilter, CourierTab } from '../lib/couriers';
import { courierPaymentFields } from '../lib/couriers';
import type { FoundPlace, InstallerPage, InstallerPayload, InstallerStatus } from '../lib/installerForm';

const enc = encodeURIComponent;

function withQuery(base: string, params: Record<string, string | null | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v);
  const s = qs.toString();
  return s ? `${base}?${s}` : base;
}

/** A courier payment row (an ordinary payment request; GET /courier-partners/payments). */
export type CourierPayment = {
  id: string; number: string; createdAt: string;
  payee: { name: string };
  requestedBy: string; teamLabel: string;
  status: string; statusLabel: string;
  /** Rupees, the server's. */
  amount: number;
  payment?: { reference?: string } | null;
  hold?: { reason?: string; byName?: string } | null;
  /** Saved with details missing (status 'incomplete'): which ones. */
  missing?: string[];
  /** The team had paid it already when recording it. */
  paidAlready?: { method: string; on: string | null; reference: string } | null;
};

/** "Customer needs an installer" on an order (/staff/order-installers). The server decides who may do what (`can`). */
export type InstallerSearch = 'needed' | 'found' | 'done';
export type InstallerRequest = {
  status: InstallerSearch; statusLabel: string; note: string;
  neededAt: string; neededBy: string; neededByTeam: string;
  installer: { installerId: string | null; name: string; phone: string; place: string; date: string; workshop?: string; address?: string } | null;
  operationsNote: string; updatedAt: string;
};
// ── The installer journey: from "needed" to "vehicle delivered" ──
export type InstallerStep = 'customer' | 'ask' | 'agree' | 'before' | 'release' | 'arrived' | 'after' | 'problem' | 'resolve' | 'fitted' | 'handover' | 'undo';
export type InstallerWaiting = { key: InstallerStep | 'find'; team: string; text: string; mine?: boolean; date?: string };
type Signed = { at: string; by: string; note: string; date?: string };
type JourneyPhoto = { id: string; contentType: string; name: string };
type ProductCheck = Signed & { skipped: boolean; late: boolean; answers: { key: string; label: string; wrong?: string; ok: boolean }[]; photos: JourneyPhoto[] };
export type InstallerJourney = {
  /** In the order life cycle: the product is checked when it reaches us, and only then goes to the garage. */
  lifeCycle?: boolean;
  /** A head or an admin let it go to the garage without the usual steps. */
  release?: Signed | null;
  stages: { key: string; label: string; state: 'done' | 'now' | 'problem' | 'later'; at: string | null }[];
  /** The order was cancelled or returned: nothing is waiting on anyone. */
  stopped: boolean;
  waiting: InstallerWaiting[];
  checklist: { key: string; label: string }[];
  customer: Signed | null; ask: Signed | null; agreed: Signed | null;
  before: ProductCheck | null; arrived: Signed | null; after: ProductCheck | null;
  problem: (Signed & { points: string; photos: JourneyPhoto[]; closed: Signed | null }) | null;
  fitted: Signed | null; handover: Signed | null;
  can: Record<InstallerStep, boolean>;
  undo: 'arrived' | 'fitted' | 'handover' | null;
};
/** The order life cycle (/staff/life-cycle): GTM's call to the customer, and how it went after the handover. */
export type OrderLifeCycle = {
  orderId: string;
  rev: number;
  call: { at: string; by: string; needs: string; fitting: boolean; handoverDate: string } | null;
  waiting: { key: string; team: string; text: string; mine: boolean }[];
  /** Why the goods may not leave yet; '' when nothing holds them. */
  held: string;
  release: { at: string; by: string; reason: string } | null;
  feedback: { at: string; by: string; result: 'good' | 'problem'; note: string } | null;
  can: { call: boolean; release: boolean; feedback: boolean };
};
export type LifeCycleSave =
  | { what: 'call'; body: { needs: string; fitting: boolean; handoverDate: string } }
  | { what: 'release'; body: { reason: string } }
  | { what: 'feedback'; body: { result: 'good' | 'problem'; note: string } };
export type OrderInstaller = {
  orderId: string;
  /** Sent back with every change, so an edit made from an old copy is refused. */
  rev: number;
  request: InstallerRequest | null;
  waitingForPayment: boolean;
  /** Null or absent while the installer journey is switched off. */
  journey?: InstallerJourney | null;
  can: { mark: boolean; editNote: boolean; remove: boolean; record: boolean };
  history: { at: string; by: string; team: string; action: string; note: string }[];
};
export type InstallerRequestRow = {
  id: string; orderNumber: string; createdAt: string; orderStatus: string;
  customer: { name: string; phone: string }; city: string; soldBy: string; items: string[];
  request: InstallerRequest;
  journey?: { waiting: InstallerWaiting[]; stage: { key: string; label: string }; customerDate: string };
};
export type InstallerTab = 'mine' | 'open' | 'finished';
export type InstallerQuery = { status?: InstallerSearch; tab?: InstallerTab; q?: string; cursor?: string | null };
/** `journey`: the installer journey is on, so the list has the team tabs. */
export type InstallerRequestPage = { requests: InstallerRequestRow[]; nextCursor: string | null; journey?: boolean };
export type InstallerDetails = { status: InstallerSearch; name: string; phone: string; place: string; date: string; note: string; installerId: string | null; workshop?: string; address?: string };

export type OrderMatch = { id: string; number: string; customer: string; total: number | null; createdAt: string };
export type CourierPage = { partners: CourierPartner[]; nextAfter: string | null };
export type CourierPaymentPage = { requests: CourierPayment[]; nextCursor: string | null };
export type RecordedCourierPayment = { id: string; number: string; amount: number; payee: { name: string } };

export const opsPaths = {
  approvals: '/approvals/summary',
  couriers: (status: CourierStatusFilter, after?: string | null, q?: string) => withQuery('/courier-partners', { status, q, after }),
  courier: (id: string) => `/courier-partners/${enc(id)}`,
  courierActive: (id: string) => `/courier-partners/${enc(id)}/active`,
  courierQr: (id: string) => `/courier-partners/${enc(id)}/qr`,
  /** The picture, for AuthImage (a path on the API host, fetched with the app's login). */
  courierQrFile: (id: string, version = '') => `/api/v1/courier-partners/${enc(id)}/qr${version ? `?v=${enc(version)}` : ''}`,
  courierPayments: (tab: CourierTab, partner?: string | null, cursor?: string | null) =>
    withQuery('/courier-partners/payments', { tab, partner, cursor }),
  courierExpense: (id?: string) => `/courier-partners/expenses${id ? `/${enc(id)}` : ''}`,
  orderLookup: (q: string) => withQuery('/payment-requests/order-lookup', { q }),
  recordCourierPayment: (id: string) => `/courier-partners/${enc(id)}/payments`,
  installers: (o: { status: InstallerStatus; q?: string; cursor?: string | null }) =>
    withQuery('/installers/admin', { limit: '50', status: o.status, q: o.q?.trim().slice(0, 80) || null, cursor: o.cursor }),
  installer: (id: string) => `/installers/admin/${enc(id)}`,
  installerRequests: (o: InstallerQuery) =>
    withQuery('/staff/order-installers', { status: o.status, tab: o.tab, q: o.q?.trim().slice(0, 80) || null, cursor: o.cursor }),
  orderInstaller: (orderId: string, what: '' | 'note' | 'remove' | 'details' = '') => `/staff/order-installers/${enc(orderId)}${what ? `/${what}` : ''}`,
  lifeCycle: (orderId: string, what: '' | LifeCycleSave['what'] = '') => `/staff/life-cycle/${enc(orderId)}${what ? `/${what}` : ''}`,
  installerStep: (orderId: string, step: InstallerStep) => `/staff/order-installers/${enc(orderId)}/journey/${step}`,
  /** A product photo, for AuthImage (streamed after the server checks who is asking). */
  installerPhoto: (orderId: string, photoId: string) => `/api/v1/staff/order-installers/${enc(orderId)}/journey/photos/${enc(photoId)}`,
  installersRoot: '/installers/admin',
  installerLookup: '/installers/admin/lookup',
  uploadSignature: '/uploads/signature',
};

export interface OpsApi {
  approvalSummary(): Promise<ApprovalSummary>;

  couriers(status: CourierStatusFilter, after?: string | null, q?: string): Promise<CourierPage>;
  courier(id: string): Promise<CourierPartner>;
  saveCourier(body: CourierInput, id?: string): Promise<CourierPartner>;
  setCourierActive(id: string, active: boolean): Promise<CourierPartner>;
  uploadCourierQr(id: string, photo: Frame, reason: string): Promise<CourierPartner>;
  courierPayments(tab: CourierTab, partner?: string | null, cursor?: string | null): Promise<CourierPaymentPage>;
  recordCourierPayment(id: string, input: { amount: string; details: string; clientId: string; bills: Frame[] }): Promise<RecordedCourierPayment>;
  /** Record a courier expense, or (with `id`) fill in / correct one. `fields`: lib/courierExpense courierExpenseFields. */
  saveCourierExpense(fields: [string, string][], files: { bills: Frame[]; proofs: Frame[] }, id?: string): Promise<PayDetail>;
  orderLookup(q: string): Promise<OrderMatch[]>;

  installers(o: { status: InstallerStatus; q?: string; cursor?: string | null }): Promise<InstallerPage>;
  /** Orders whose customer needs an installer (operations and the admin). */
  installerRequests(o: InstallerQuery): Promise<InstallerRequestPage>;
  /** Is the installer journey switched on? It opens the list to GTM and Procurement. */
  installerJourneyOn(): Promise<boolean>;
  /** Null while the life cycle is switched off, or on an order from before it. */
  lifeCycle(orderId: string): Promise<OrderLifeCycle | null>;
  saveLifeCycle(orderId: string, rev: number, requestId: string, save: LifeCycleSave): Promise<OrderLifeCycle | null>;
  orderInstaller(orderId: string): Promise<OrderInstaller>;
  markInstallerNeeded(orderId: string, note: string): Promise<OrderInstaller>;
  editInstallerNote(orderId: string, rev: number, note: string): Promise<OrderInstaller>;
  removeInstallerNeed(orderId: string, rev: number, reason: string): Promise<OrderInstaller>;
  recordInstaller(orderId: string, rev: number, details: InstallerDetails): Promise<OrderInstaller>;
  /** One step of the journey. `body` carries its own `requestId`, so the same form sent twice is saved once. */
  installerStep(orderId: string, step: InstallerStep, rev: number, body: Record<string, string>, photos: Frame[]): Promise<OrderInstaller>;

  installer(id: string): Promise<Record<string, unknown>>;
  lookupPlace(place: string): Promise<FoundPlace>;
  saveInstaller(body: InstallerPayload, id?: string): Promise<void>;
  removeInstaller(id: string): Promise<void>;
  installerPhotoTarget(contentType: string): Promise<ImageUploadCreds>;
}

export function createOpsApi({ http, isWeb }: { http: Http; isWeb: boolean }): OpsApi {
  return {
    approvalSummary: async () => {
      const r = await http.get<Partial<ApprovalSummary>>(opsPaths.approvals);
      return { sections: r.sections ?? [], total: r.total ?? 0 };
    },

    couriers: async (status, after, q) => {
      const r = await http.get<Partial<CourierPage>>(opsPaths.couriers(status, after, q));
      return { partners: r.partners ?? [], nextAfter: r.nextAfter ?? null };
    },
    courier: async (id) => (await http.get<{ partner: CourierPartner }>(opsPaths.courier(id))).partner,
    saveCourier: async (body, id) => (id
      ? await http.put<{ partner: CourierPartner }>(opsPaths.courier(id), body)
      : await http.post<{ partner: CourierPartner }>('/courier-partners', body)).partner,
    setCourierActive: async (id, active) => (await http.post<{ partner: CourierPartner }>(opsPaths.courierActive(id), { active })).partner,
    async uploadCourierQr(id, photo, reason) {
      const form = new FormData();
      await withPhoto(form, photo, isWeb, 'qr', 1);
      if (reason.trim()) form.append('reason', reason.trim());
      return (await http.upload<{ partner: CourierPartner }>(opsPaths.courierQr(id), form)).partner;
    },
    courierPayments: async (tab, partner, cursor) => {
      const r = await http.get<Partial<CourierPaymentPage>>(opsPaths.courierPayments(tab, partner, cursor));
      return { requests: r.requests ?? [], nextCursor: r.nextCursor ?? null };
    },
    async recordCourierPayment(id, input) {
      const form = new FormData();
      for (const [k, v] of courierPaymentFields(input.amount, input.details, input.clientId)) form.append(k, v);
      for (const [i, b] of input.bills.entries()) await withPhoto(form, b, isWeb, 'bill', i + 1);
      return (await http.upload<{ request: RecordedCourierPayment }>(opsPaths.recordCourierPayment(id), form)).request;
    },
    async saveCourierExpense(fields, { bills, proofs }, id) {
      const form = new FormData();
      for (const [k, v] of fields) form.append(k, v);
      for (const [i, b] of bills.entries()) await withPhoto(form, b, isWeb, 'bill', i + 1);
      for (const [i, p] of proofs.entries()) await withPhoto(form, p, isWeb, 'proof', i + 1);
      return (await http.upload<{ request: PayDetail }>(opsPaths.courierExpense(id), form, id ? 'PUT' : 'POST')).request;
    },
    orderLookup: async (q) => (await http.get<{ orders?: OrderMatch[] }>(opsPaths.orderLookup(q))).orders ?? [],

    installers: async (o) => {
      const r = await http.get<Partial<InstallerPage>>(opsPaths.installers(o));
      return { items: r.items ?? [], nextCursor: r.nextCursor ?? null, summary: r.summary };
    },
    installerRequests: async (o) => {
      const r = await http.get<Partial<InstallerRequestPage>>(opsPaths.installerRequests(o));
      return { requests: r.requests ?? [], nextCursor: r.nextCursor ?? null, ...(r.journey ? { journey: true } : {}) };
    },
    installerJourneyOn: async () => (await http.get<{ flags?: Record<string, boolean> }>('/features/team-panel')).flags?.['installer-journey'] === true,
    async installerStep(id, step, rev, body, photos) {
      const form = new FormData();
      for (const [k, v] of Object.entries({ ...body, rev: String(rev) })) form.append(k, v);
      for (const [i, p] of photos.entries()) await withPhoto(form, p, isWeb, 'photo', i + 1);
      return (await http.upload<{ installer: OrderInstaller }>(opsPaths.installerStep(id, step), form)).installer;
    },
    lifeCycle: async (id) => (await http.get<{ lifeCycle?: OrderLifeCycle | null }>(opsPaths.lifeCycle(id))).lifeCycle ?? null,
    saveLifeCycle: async (id, rev, requestId, { what, body }) => {
      const sent = { ...body, rev, requestId };
      const path = opsPaths.lifeCycle(id, what);
      const r = what === 'release' ? await http.post<{ lifeCycle: OrderLifeCycle | null }>(path, sent) : await http.put<{ lifeCycle: OrderLifeCycle | null }>(path, sent);
      return r.lifeCycle;
    },
    orderInstaller: async (id) => (await http.get<{ installer: OrderInstaller }>(opsPaths.orderInstaller(id))).installer,
    markInstallerNeeded: async (id, note) => (await http.post<{ installer: OrderInstaller }>(opsPaths.orderInstaller(id), { note })).installer,
    editInstallerNote: async (id, rev, note) => (await http.put<{ installer: OrderInstaller }>(opsPaths.orderInstaller(id, 'note'), { note, rev })).installer,
    removeInstallerNeed: async (id, rev, reason) => (await http.post<{ installer: OrderInstaller }>(opsPaths.orderInstaller(id, 'remove'), { rev, reason })).installer,
    recordInstaller: async (id, rev, details) => (await http.put<{ installer: OrderInstaller }>(opsPaths.orderInstaller(id, 'details'), { ...details, rev })).installer,

    installer: async (id) => (await http.get<{ installer: Record<string, unknown> }>(opsPaths.installer(id))).installer,
    lookupPlace: async (place) => (await http.post<{ place: FoundPlace }>(opsPaths.installerLookup, { place: place.trim().slice(0, 2000) })).place,
    async saveInstaller(body, id) {
      if (id) await http.put(opsPaths.installer(id), body);
      else await http.post(opsPaths.installersRoot, body);
    },
    async removeInstaller(id) { await http.del(opsPaths.installer(id)); },
    installerPhotoTarget: (contentType) => http.post<ImageUploadCreds>(opsPaths.uploadSignature, { folder: 'installers', files: [{ contentType }] }),
  };
}
