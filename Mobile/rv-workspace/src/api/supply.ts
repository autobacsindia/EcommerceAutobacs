/**
 * Returns work, the supplier directory and supplier enquiries — RV web's
 * ReturnPanel / SupplierClaims, SupplierDirectory and EnquiryDetail, the same
 * endpoints:
 *
 *   One return        GET  /staff/returns/:id
 *   Raise             GET  /staff/returns/orders/:orderId/options, POST /staff/returns/upload-targets, POST /staff/returns
 *   Check 1           POST /staff/returns/:id/review            { decision, faults, notes?, destination } | { decision:'reject', rejectionReason }
 *   Pickup            POST /staff/returns/:id/pickup            { provider, trackingNumber, bookedBy }
 *                     POST /staff/returns/:id/dropped-at-store  {}
 *                     POST /staff/returns/:id/pickup-failed     { note, expectedAttempts }
 *                     POST /staff/returns/:id/received          {}
 *   Check 2           POST /staff/returns/:id/inspection        multipart photo[] + passed, notes, disposition|failAction, faults?, pickupCost*
 *                     POST /staff/returns/:id/supplier-check    passed, notes (+ photo[])
 *   Supplier claim    POST /staff/returns/:id/claims            { supplierName }
 *                     POST …/claims/:claimId/{answer,ship-back,settlement,received}
 *   Suppliers         GET /suppliers/:id · POST /suppliers · PUT /suppliers/:id · POST /suppliers/:id/active
 *                     POST /suppliers/:id/account-number        accounts: the full number, once, audit-logged
 *   Enquiries         GET /supplier-enquiries/:id · POST …/suppliers/:rowId/sent · POST …/close · POST …/reopen
 *                     PUT …/suppliers/:rowId/quote { quotes, note }   a supplier's reply, typed in (price as rupees text)
 *
 * Every return action answers with the whole return; the screen shows that and
 * nothing else. RV web sends NO version or idempotency field on these return
 * and supplier writes (the server's state machine and its `can` flags refuse a
 * step that was already taken) — the app sends the same bodies, no more.
 * A supplier's full account number is never kept by this module: list rows are
 * stripped of it (queues.ts) and `supplier()` / `revealAccount()` hand it
 * straight to the form, which holds it in its own state only.
 */
import type { Http } from './http';
import type { ReturnCredentials } from '../files/returnUpload';
import type { RaiseBody, RaiseOptions } from '../lib/returnRaise';
import type { Frame } from './types';
import { uploadTimeout } from '../lib/taskFiles';
import { withPhoto } from './tasks';

const enc = encodeURIComponent;

// ── returns ──────────────────────────────────────────────────────────────────

export type ReturnFault = 'ours' | 'customer';
export type FaultChoices = Record<string, { confirmed: ReturnFault; note: string }>;

export type ReturnClaim = {
  _id: string;
  status: 'open' | 'accepted' | 'rejected' | 'promised' | 'settled';
  supplierName: string;
  paymentRequestRef?: string | null;
  answer?: { accepted: boolean | null; reference?: string | null; note?: string | null };
  shipBack?: { courier?: string | null; trackingNumber?: string | null };
  supplierCheck?: { passed: boolean | null; notes?: string | null };
  settlement?: {
    kind: 'credit_note' | 'refund' | 'free_replacement' | null;
    amountPaise: number | null;
    reference?: string | null;
    promisedAt?: string | null;
    received?: { method: 'bank' | 'deducted' | null; utr?: string | null; deductedFromRef?: string | null; note?: string | null; byName?: string; at?: string | null };
  };
  loss?: { recorded: boolean; note?: string | null };
};

export type ReturnLine = {
  key?: string;
  orderItemId: string | null;
  name: string;
  quantity: number;
  unitPrice: number;
  /** The reason code (lib/returnEdit RETURN_REASON_OPTIONS); the label is the server's. */
  reason?: string;
  reasonLabel: string;
  fault: { claimed: ReturnFault; confirmed: ReturnFault | null; note: string | null };
};

/** GET /staff/returns/:id — everything the return screen shows (returnService view). */
export type ReturnCase = {
  id: string;
  ref: string;
  orderId: string;
  orderNumber: string | null;
  customer: string;
  status: string;
  stage: string;
  origin?: string;
  destination: 'warehouse' | 'supplier' | null;
  supplierName: string | null;
  pickupMode: string | null;
  pickupAttempts: number;
  problemDescription: string;
  raisedBy: string | null;
  seller: string;
  customerContact: { name: string; phone: string; alternatePhone?: string; email?: string };
  lines: ReturnLine[];
  evidence: { video: { url: string } | null; videoLink?: string | null; proofOfPurchase: { url: string } | null; images: { url: string }[] };
  files: { id: string; purpose: string; claimId: string | null; name: string; contentType: string }[];
  destinationOptions: { suppliers: string[] };
  courier: { provider?: string; trackingNumber?: string; bookedAt?: string } | null;
  pickup: { mode: string | null; bookedBy: 'us' | 'supplier' | null; note?: string | null } | null;
  inspection: {
    passed: boolean | null; notes?: string; disposition?: string | null; failAction?: string | null;
    supplierCheck?: { passed: boolean | null; notes?: string | null; byName?: string };
  } | null;
  rejectionReason: string | null;
  /** The server's refund figures (shown only; the refund itself is on the Return refund screen). */
  refundDetail: { status?: string; finalAmount?: number; pickupDeduction?: number; pickupDeductionReason?: string | null } | null;
  supplierClaims: ReturnClaim[];
  repeatReturns: number;
  timeline: { status: string; note?: string; timestamp: string }[];
  can: {
    review: boolean; pickup: boolean; droppedAtStore: boolean; received: boolean; supplierCheck: boolean;
    inspect: boolean; refund: boolean; supplierClaims: boolean; supplierMoney: boolean;
    /** Edit a raised return: the text, the items (down only), the evidence. `editLock` says why not. */
    edit?: boolean; editReason?: boolean; editRemoveLine?: boolean;
    /** Operations, after inspection and before the refund is sent: the pickup cost taken off the refund. */
    editPickupCost?: boolean;
  };
  editLock?: string | null;
  /** The version an edit saves against — a stale form is refused (409), never merged. */
  updatedAt?: string;
};
export type ReturnEditBody = import('../lib/returnEdit').ReturnEditBody;

export type ReturnActionBody = Record<string, unknown>;

/**
 * The multipart fields RV web's useReturnAction builds: null/undefined dropped,
 * objects as JSON, the rest as text. Pure, tested.
 */
export function returnFormFields(body: ReturnActionBody): [string, string][] {
  const out: [string, string][] = [];
  for (const [k, v] of Object.entries(body)) {
    if (v === undefined || v === null) continue;
    out.push([k, typeof v === 'object' ? JSON.stringify(v) : String(v)]);
  }
  return out;
}

export const returnPaths = {
  one: (id: string) => `/staff/returns/${enc(id)}`,
  raiseOptions: (orderId: string) => `/staff/returns/orders/${enc(orderId)}/options`,
  uploadTargets: '/staff/returns/upload-targets',
  /** `step` is the web's own path: '/review', '/pickup', '/claims/<id>/answer'… */
  action: (id: string, step: string) => `/staff/returns/${enc(id)}/${step.split('/').filter(Boolean).map(enc).join('/')}`,
  /** A private step photo (inspection, supplier check) — fetched with the app's login. */
  file: (id: string, fileId: string) => `/api/v1/staff/returns/${enc(id)}/files/${enc(fileId)}`,
};

// ── suppliers ────────────────────────────────────────────────────────────────

/** Where a supplier is: staff only, customers read `shipsFromCity`. `place` may be ''. */
export type SupplierLocation = { stateCode: string; state: string; districtCode: string; district: string; place: string };
export type NamedPlace = { code: string; name: string; aka?: string[] };
/** GET /suppliers/locations: every state and union territory with its districts. */
export type SupplierLocations = { states: (NamedPlace & { districts: NamedPlace[] })[]; canAdd: boolean };
/** GET /suppliers/locations/places?district=: its towns, each with the city a customer would read. */
export type DistrictPlaces = { places: { name: string; aka: string[]; added?: boolean; customerCity: string }[]; customerCity: string };

export type SupplierMethod = 'bank' | 'upi' | 'none';
export type SupplierPayInput = {
  method: SupplierMethod; upiId: string; accountName: string; accountNumber: string; ifsc: string; swift: string; bankName: string;
};
export type SupplierInput = {
  name: string; contactPerson: string; phone: string; email: string; gstin: string; address: string; notes: string;
  /** The city their parcels leave from; customers may read it. Sent only when known or picked. */
  shipsFromCity?: string;
  /** Sent only when it was changed here; null clears it. The server sets `shipsFromCity` from it. */
  location?: Pick<SupplierLocation, 'stateCode' | 'districtCode' | 'place'> | null;
  payment: SupplierPayInput;
};
/** GET /suppliers/:id — `payment.accountNumber` is filled only for those who edit suppliers (procurement, admin). */
export type SupplierFull = Omit<SupplierInput, 'location'> & {
  /** Missing from an older server; null when none was chosen. */
  location?: SupplierLocation | null;
  id: string;
  active: boolean;
  payment: SupplierPayInput & { accountMasked: string };
  bankChangedAt: string | null;
  bankChangedBy: string;
  updatedAt: string;
  /** What they owe us, per currency: only for the teams the server shows it to. */
  credit?: { currency: string; owed: number; owedText: string }[];
  can: { edit: boolean; revealAccount?: boolean };
};

// ── supplier enquiries ───────────────────────────────────────────────────────

export type EnquiryItemFull = {
  id: string; productId?: string | null; name: string; brand: string; partNo: string; fitment: string; qty: number; unit: string;
  targetPaise: number | null; note: string; image?: string; photos?: { id: string; name: string; contentType?: string }[];
};
export type EnquiryQuote = {
  itemId: string; unitPaise: number | null; gstRate: number | null; gstIncluded: boolean;
  available: '' | 'yes' | 'partial' | 'no'; dispatchDays: number | null; note: string;
};
export type EnquirySupplierRow = {
  id: string; supplierId: string; name: string; phone: string; sentAt: string | null; repliedAt: string | null;
  repliedVia?: '' | 'staff' | 'app'; note: string; quotes: EnquiryQuote[];
};
export type EnquiryFull = {
  id: string; ref: string; status: 'sent' | 'replied' | 'closed';
  neededBy: string | null; deliverTo: string; notes: string; showTargetPrice: boolean; contactName: string;
  createdByName: string; createdAt: string; updatedAt: string;
  closedAt: string | null; closedByName: string; closeNote: string; chosenSupplierRow: string | null;
  items: EnquiryItemFull[];
  suppliers: EnquirySupplierRow[];
  /** itemId → supplier row id with the lowest price incl. GST — worked out by the server. */
  best: Record<string, string>;
};

/** A catalogue match for an item line (GET /supplier-enquiries/products?q=). The price is not used by the form. */
export type EnquiryProduct = { id: string; name: string; sku: string; image: string };
/** A supplier to send to: only what the picker shows — bank details are dropped as the row arrives. */
export type EnquirySupplierOption = { id: string; name: string; phone: string; contactPerson: string };
export type EnquiryBody = import('../lib/enquiryForm').EnquiryBody;

export type EnquiryQuoteBody = ReturnType<typeof import('../lib/enquiryQuote').quoteBody>;

// ── API ──────────────────────────────────────────────────────────────────────

export interface SupplyApi {
  returnCase(id: string): Promise<ReturnCase>;
  /** One step on a return; multipart when photos are attached, JSON otherwise. Answers with the server's return. */
  returnAction(id: string, step: string, body: ReturnActionBody, photos?: Frame[]): Promise<ReturnCase>;
  /** PATCH /staff/returns/:id with the `updatedAt` it was read with. The server reprices the refund; a stale form is a 409. */
  editReturn(id: string, body: ReturnEditBody): Promise<ReturnCase>;
  /** GET /staff/returns/orders/:orderId/options — what can come back on this order, and until when. */
  returnRaiseOptions(orderId: string): Promise<RaiseOptions>;
  /** POST /staff/returns/upload-targets { files:[{slot, contentType}] } — a one-use place to upload one file. */
  returnUploadTargets(slot: string, contentType: string): Promise<ReturnCredentials>;
  /** POST /staff/returns — raise it (the customer is emailed). RV web sends no idempotency key; neither does this. */
  raiseReturn(body: RaiseBody): Promise<{ id: string; ref: string }>;

  supplier(id: string): Promise<SupplierFull>;
  supplierLocations(): Promise<SupplierLocations>;
  districtPlaces(districtCode: string): Promise<DistrictPlaces>;
  /** A town the list does not have; already there by any spelling = the saved one comes back. */
  addSupplierPlace(body: { stateCode: string; districtCode: string; name: string }): Promise<{ name: string }>;
  createSupplier(body: SupplierInput): Promise<SupplierFull>;
  updateSupplier(id: string, body: SupplierInput): Promise<SupplierFull>;
  setSupplierActive(id: string, active: boolean): Promise<void>;
  /** Accounts: the full account number (the server logs who looked). Never cached. */
  revealAccount(id: string): Promise<string>;

  enquiry(id: string): Promise<EnquiryFull>;
  /** Catalogue search for an item line (2+ letters; the same search the quotation form uses). */
  enquiryProducts(q: string): Promise<EnquiryProduct[]>;
  /** Active suppliers to send to: searched by the server, or A–Z when nothing is typed (first page only). */
  enquirySuppliers(q: string): Promise<EnquirySupplierOption[]>;
  /** POST with `formKey`: a second press, or a retry after a lost answer, returns the SAME enquiry. */
  createEnquiry(body: EnquiryBody): Promise<EnquiryFull>;
  /** PUT with the `updatedAt` it was read with: someone else's change, or a closed enquiry, is a 409. */
  updateEnquiry(id: string, body: EnquiryBody): Promise<EnquiryFull>;
  /** Photos of one item (up to 3 for each item); a closed enquiry refuses them. */
  addEnquiryPhotos(id: string, itemId: string, photos: Frame[]): Promise<EnquiryFull>;
  removeEnquiryPhoto(id: string, photoId: string): Promise<EnquiryFull>;
  markEnquirySent(id: string, rowId: string): Promise<EnquiryFull>;
  closeEnquiry(id: string, input: { note: string; chosenRowId: string | null }): Promise<EnquiryFull>;
  reopenEnquiry(id: string): Promise<EnquiryFull>;
  /** What one supplier replied (replaces that supplier's quotes). RV web sends no version; a closed enquiry is refused (409). */
  saveEnquiryQuote(id: string, rowId: string, body: EnquiryQuoteBody): Promise<EnquiryFull>;
}

export function createSupplyApi({ http, isWeb = false }: { http: Http; isWeb?: boolean }): SupplyApi {
  const S = '/suppliers';
  const E = '/supplier-enquiries';
  return {
    returnCase: async (id) => (await http.get<{ return: ReturnCase }>(returnPaths.one(id))).return,
    async returnAction(id, step, body, photos) {
      const path = returnPaths.action(id, step);
      if (photos?.length) {
        const form = new FormData();
        for (const [k, v] of returnFormFields(body)) form.append(k, v);
        for (let i = 0; i < photos.length; i++) await withPhoto(form, photos[i], isWeb, 'photo', i + 1);
        return (await http.upload<{ return: ReturnCase }>(path, form)).return;
      }
      return (await http.post<{ return: ReturnCase }>(path, body)).return;
    },

    editReturn: async (id, body) => (await http.patch<{ return: ReturnCase }>(returnPaths.one(id), body)).return,
    returnRaiseOptions: async (orderId) => (await http.get<{ options: RaiseOptions }>(returnPaths.raiseOptions(orderId))).options,
    returnUploadTargets: (slot, contentType) => http.post<ReturnCredentials>(returnPaths.uploadTargets, { files: [{ slot, contentType }] }),
    raiseReturn: async (body) => {
      const r = (await http.post<{ return: { id: string; ref: string } }>('/staff/returns', body)).return;
      return { id: r.id, ref: r.ref };
    },

    supplier: async (id) => (await http.get<{ supplier: SupplierFull }>(`${S}/${enc(id)}`)).supplier,
    supplierLocations: () => http.get<SupplierLocations>(`${S}/locations`),
    districtPlaces: (code) => http.get<DistrictPlaces>(`${S}/locations/places?district=${enc(code)}`),
    addSupplierPlace: async (body) => (await http.post<{ place: { name: string } }>(`${S}/locations/places`, body)).place,
    createSupplier: async (body) => (await http.post<{ supplier: SupplierFull }>(S, body)).supplier,
    updateSupplier: async (id, body) => (await http.put<{ supplier: SupplierFull }>(`${S}/${enc(id)}`, body)).supplier,
    async setSupplierActive(id, active) {
      await http.post(`${S}/${enc(id)}/active`, { active });
    },
    revealAccount: async (id) => (await http.post<{ accountNumber: string }>(`${S}/${enc(id)}/account-number`, {})).accountNumber,

    enquiry: async (id) => (await http.get<{ enquiry: EnquiryFull }>(`${E}/${enc(id)}`)).enquiry,
    enquiryProducts: async (q) =>
      ((await http.get<{ products: EnquiryProduct[] }>(`${E}/products?q=${enc(q.trim().slice(0, 100))}`)).products ?? [])
        .map((p) => ({ id: p.id, name: p.name, sku: p.sku ?? '', image: p.image ?? '' })),
    async enquirySuppliers(q) {
      const term = q.trim().slice(0, 100);
      const path = term ? `${S}?q=${enc(term)}&status=active` : `${S}?status=active&sort=name`;
      const page = await http.get<{ suppliers: EnquirySupplierOption[] }>(path);
      return (page.suppliers ?? []).map((x) => ({ id: x.id, name: x.name, phone: x.phone ?? '', contactPerson: x.contactPerson ?? '' }));
    },
    createEnquiry: async (body) => (await http.post<{ enquiry: EnquiryFull }>(E, body)).enquiry,
    updateEnquiry: async (id, body) => (await http.put<{ enquiry: EnquiryFull }>(`${E}/${enc(id)}`, body)).enquiry,
    async addEnquiryPhotos(id, itemId, photos) {
      const form = new FormData();
      for (const [i, p] of photos.entries()) await withPhoto(form, p, isWeb, 'photo', i + 1);
      return (await http.upload<{ enquiry: EnquiryFull }>(`${E}/${enc(id)}/items/${enc(itemId)}/photos`, form, 'POST', uploadTimeout(photos))).enquiry;
    },
    removeEnquiryPhoto: async (id, photoId) => (await http.del<{ enquiry: EnquiryFull }>(`${E}/${enc(id)}/photos/${enc(photoId)}`)).enquiry,
    markEnquirySent: async (id, rowId) => (await http.post<{ enquiry: EnquiryFull }>(`${E}/${enc(id)}/suppliers/${enc(rowId)}/sent`, {})).enquiry,
    closeEnquiry: async (id, input) => (await http.post<{ enquiry: EnquiryFull }>(`${E}/${enc(id)}/close`, input)).enquiry,
    saveEnquiryQuote: async (id, rowId, body) =>
      (await http.put<{ enquiry: EnquiryFull }>(`${E}/${enc(id)}/suppliers/${enc(rowId)}/quote`, body)).enquiry,
    reopenEnquiry: async (id) => (await http.post<{ enquiry: EnquiryFull }>(`${E}/${enc(id)}/reopen`, {})).enquiry,
  };
}
