/**
 * The real supplier API (`/api/v1/partner/*`, routes/partner.js on branch
 * claude/partner-supplier-api-353d96; contract in that session's hand-over
 * note `partner-supplier-api.md`).
 *
 * EVERY path and response shape lives in this file. Bodies are strict
 * allow-lists on the server (unknown key → 400 UNKNOWN_FIELDS), so we send only
 * input fields — never view fields like id/status/images (except `rev`).
 */
import { API_URL, ApiError, fileForm, http } from './client';
import type {
  Availability,
  CodeLookup,
  Godown,
  SerialDetail,
  SerialUnit,
  AuthResult,
  DocumentKind,
  Enquiry,
  EnquiryFilter,
  EnquirySummary,
  PaymentsSummary,
  ReplyInput,
  SupplierPayment,
  Update,
  Listing,
  StockMove,
  StockFilter,
  Dashboard,
  Expense,
  ImportResult,
  ExpenseReport,
  StockReport,
  StockTake,
  StockTakeReport,
  SalesInsights,
  PaymentStatement,
  ListingInput,
  ListingStatus,
  LocalFile,
  Page,
  PartnerApi,
  ProfileInput,
  SignUpInput,
  SupplierAccount,
} from './types';

type Envelope = Record<string, unknown> & { data?: Record<string, unknown> };

function pick<T>(res: Envelope, ...names: string[]): T {
  const scopes = [res, res.data ?? {}];
  for (const scope of scopes) {
    for (const n of names) {
      const v = (scope as Record<string, unknown>)[n];
      if (v !== undefined && v !== null) return v as T;
    }
  }
  throw new ApiError('The server sent an unexpected reply. Please update the app or try again.', 200, 'BAD_SHAPE');
}

const account = (r: Envelope) => pick<SupplierAccount>(r, 'account', 'supplier', 'me');
const listing = (r: Envelope) => pick<Listing>(r, 'listing');
const auth = (r: Envelope): AuthResult => ({ token: pick<string>(r, 'token', 'accessToken'), account: account(r) });

const P = '/partner';

/** Last segment of an image key ("…/photo-abc.jpg" → "photo-abc.jpg") — the API's photoId. */
export const photoIdOf = (key: string) => key.split('/').pop() ?? key;

export const partnerApi: PartnerApi = {
  async signUp(input: SignUpInput) {
    return auth(await http.post<Envelope>(`${P}/auth/signup`, input));
  },
  async verifyEmail(code) {
    return account(await http.post<Envelope>(`${P}/auth/verify-email`, { code }));
  },
  async resendCode() {
    await http.post(`${P}/auth/resend-code`, {});
  },
  async signIn(email, password) {
    return auth(await http.post<Envelope>(`${P}/auth/login`, { email, password }));
  },
  async forgotPassword(email) {
    await http.post(`${P}/auth/forgot`, { email });
  },
  async resetPassword(email, code, password) {
    return auth(await http.post<Envelope>(`${P}/auth/reset`, { email, code, password }));
  },
  async signOutEverywhere() {
    await http.post(`${P}/auth/logout-all`, {});
  },
  async changePassword(currentPassword, newPassword) {
    return auth(await http.post<Envelope>(`${P}/auth/change-password`, { currentPassword, newPassword }));
  },

  async me() {
    return account(await http.get<Envelope>(`${P}/me`));
  },
  async updateMe(input: ProfileInput) {
    return account(await http.patch<Envelope>(`${P}/me`, input));
  },
  async uploadDocument(kind: DocumentKind, file: LocalFile) {
    return account(await http.upload<Envelope>(`${P}/me/documents/${kind}`, await fileForm('file', file)));
  },
  async submitForReview() {
    return account(await http.post<Envelope>(`${P}/me/submit`, {}));
  },

  async listListings({ status, cursor, limit = 20, q: text, stock }: { status?: ListingStatus; cursor?: string | null; limit?: number; q?: string; stock?: StockFilter }) {
    const q = new URLSearchParams({ limit: String(limit) });
    if (status) q.set('status', status);
    if (cursor) q.set('cursor', cursor);
    if (text) q.set('q', text);
    if (stock) q.set('stock', stock);
    const r = await http.get<Envelope>(`${P}/listings?${q.toString()}`);
    return {
      items: pick<Listing[]>(r, 'listings', 'items'),
      nextCursor: ((r.nextCursor ?? r.data?.nextCursor) as string | null | undefined) ?? null,
    } satisfies Page<Listing>;
  },
  async getListing(id) {
    return listing(await http.get<Envelope>(`${P}/listings/${encodeURIComponent(id)}`));
  },
  async createListing(input: ListingInput) {
    return listing(await http.post<Envelope>(`${P}/listings`, input));
  },
  async updateListing(id, rev, input: Partial<ListingInput>) {
    return listing(await http.patch<Envelope>(`${P}/listings/${encodeURIComponent(id)}`, { ...input, rev }));
  },
  async uploadListingPhoto(id, file: LocalFile) {
    return listing(await http.upload<Envelope>(`${P}/listings/${encodeURIComponent(id)}/photos`, await fileForm('photo', file)));
  },
  async deleteListingPhoto(id, key) {
    return listing(await http.del<Envelope>(`${P}/listings/${encodeURIComponent(id)}/photos/${encodeURIComponent(photoIdOf(key))}`));
  },
  async submitListing(id) {
    return listing(await http.post<Envelope>(`${P}/listings/${encodeURIComponent(id)}/submit`, {}));
  },
  async withdrawListing(id) {
    return listing(await http.post<Envelope>(`${P}/listings/${encodeURIComponent(id)}/withdraw`, {}));
  },
  async dashboard() {
    return (await http.get<Envelope>(`${P}/dashboard`)) as unknown as Dashboard;
  },
  async moveStock(id, input) {
    const r = await http.post<Envelope>(`${P}/listings/${encodeURIComponent(id)}/stock`, input);
    return { listing: listing(r), move: pick<StockMove>(r, 'move'), replayed: r.replayed === true };
  },
  async listStockMoves({ listingId = null, cursor, limit = 20 }) {
    const q = new URLSearchParams({ limit: String(limit) });
    if (cursor) q.set('cursor', cursor);
    const path = listingId ? `${P}/listings/${encodeURIComponent(listingId)}/stock-moves` : `${P}/stock-moves`;
    const r = await http.get<Envelope>(`${path}?${q.toString()}`);
    return { items: pick<StockMove[]>(r, 'items'), nextCursor: ((r.nextCursor ?? r.data?.nextCursor) as string | null | undefined) ?? null };
  },
  async importListings(csv, apply) {
    return (await http.post<Envelope>(`${P}/listings/import`, { csv, apply })) as unknown as ImportResult;
  },
  async listExpenses({ month, category = null, cursor, limit = 30 }) {
    const q = new URLSearchParams({ limit: String(limit) });
    if (month) q.set('month', month);
    if (category) q.set('category', category);
    if (cursor) q.set('cursor', cursor);
    const r = await http.get<Envelope>(`${P}/expenses?${q.toString()}`);
    return { items: pick<Expense[]>(r, 'items'), nextCursor: ((r.nextCursor ?? r.data?.nextCursor) as string | null | undefined) ?? null };
  },
  async expenseReport({ to, months }) {
    return (await http.get<Envelope>(`${P}/expenses/report?to=${encodeURIComponent(to)}&months=${months}`)) as unknown as ExpenseReport;
  },
  async stockReport({ from, to }) {
    const q = new URLSearchParams({ from, to });
    return (await http.get<Envelope>(`${P}/reports/stock?${q.toString()}`)) as unknown as StockReport;
  },
  async salesInsights({ days, listingId }) {
    const q = new URLSearchParams({ days: String(days), ...(listingId ? { listingId } : {}) });
    return (await http.get<Envelope>(`${P}/reports/sales?${q.toString()}`)) as unknown as SalesInsights;
  },
  async listStockTakes({ cursor }) {
    return (await http.get<Envelope>(`${P}/stock-takes${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`)) as unknown as Page<StockTake>;
  },
  async startStockTake(godown) {
    return pick<StockTake>(await http.post<Envelope>(`${P}/stock-takes`, { godown }), 'take');
  },
  async stockTakeReport(id) {
    return (await http.get<Envelope>(`${P}/stock-takes/${encodeURIComponent(id)}`)) as unknown as StockTakeReport;
  },
  async finishStockTake(id) {
    return pick<StockTake>(await http.post<Envelope>(`${P}/stock-takes/${encodeURIComponent(id)}/finish`, {}), 'take');
  },
  async paymentStatement(month) {
    return (await http.get<Envelope>(`${P}/payments/statement?month=${encodeURIComponent(month)}`)) as unknown as PaymentStatement;
  },
  async statementLink(month, format) {
    const r = (await http.post<Envelope>(`${P}/payments/statement/link`, { month, format })) as unknown as { path: string; expiresAt: string };
    return { url: `${API_URL}${r.path}`, expiresAt: r.expiresAt };
  },
  async lookupCode(code) {
    return (await http.get<Envelope>(`${P}/lookup?${new URLSearchParams({ code }).toString()}`)) as unknown as CodeLookup;
  },
  async listGodowns() {
    return pick<Godown[]>(await http.get<Envelope>(`${P}/godowns`), 'godowns');
  },
  async addGodown(name) {
    return pick<Godown[]>(await http.post<Envelope>(`${P}/godowns`, { name }), 'godowns');
  },
  async updateGodown(id, input) {
    return pick<Godown[]>(await http.patch<Envelope>(`${P}/godowns/${encodeURIComponent(id)}`, input), 'godowns');
  },
  async setSerialTracking(listingId, on) {
    return listing(await http.post<Envelope>(`${P}/listings/${encodeURIComponent(listingId)}/serial-tracking`, { on }));
  },
  async listSerials(listingId, { status = 'in_stock', cursor, limit = 50 }) {
    const q = new URLSearchParams({ status, limit: String(limit) });
    if (cursor) q.set('cursor', cursor);
    return (await http.get<Envelope>(`${P}/listings/${encodeURIComponent(listingId)}/serials?${q.toString()}`)) as unknown as Page<SerialUnit>;
  },
  async findSerial(q) {
    const r = await http.get<Envelope>(`${P}/serials?${new URLSearchParams({ q }).toString()}`);
    return (r.serial ?? null) as SerialDetail | null;
  },
  async labelsLink(input) {
    const r = (await http.post<Envelope>(`${P}/labels`, input)) as unknown as { path: string; expiresAt: string; labels: number; pages: number };
    return { url: `${API_URL}${r.path}`, expiresAt: r.expiresAt, labels: r.labels, pages: r.pages };
  },
  async createExpense(input, key) {
    return pick<Expense>(await http.post<Envelope>(`${P}/expenses`, { ...input, key }), 'expense');
  },
  async updateExpense(id, input) {
    return pick<Expense>(await http.patch<Envelope>(`${P}/expenses/${encodeURIComponent(id)}`, input), 'expense');
  },
  async deleteExpense(id) {
    await http.del<Envelope>(`${P}/expenses/${encodeURIComponent(id)}`);
  },
  async setAvailability(id, availability: Availability) {
    return listing(await http.patch<Envelope>(`${P}/listings/${encodeURIComponent(id)}/availability`, { availability }));
  },

  async listEnquiries({ filter = 'open', cursor, limit = 20 }: { filter?: EnquiryFilter; cursor?: string | null; limit?: number }) {
    const q = new URLSearchParams({ limit: String(limit), filter });
    if (cursor) q.set('cursor', cursor);
    const r = await http.get<Envelope>(`${P}/enquiries?${q.toString()}`);
    return {
      items: pick<EnquirySummary[]>(r, 'enquiries', 'items'),
      nextCursor: ((r.nextCursor ?? r.data?.nextCursor) as string | null | undefined) ?? null,
      linked: (r.linked ?? r.data?.linked) !== false,
    };
  },
  async getEnquiry(id) {
    return pick<Enquiry>(await http.get<Envelope>(`${P}/enquiries/${encodeURIComponent(id)}`), 'enquiry');
  },
  async replyEnquiry(id, input: ReplyInput) {
    return pick<Enquiry>(await http.put<Envelope>(`${P}/enquiries/${encodeURIComponent(id)}/reply`, input), 'enquiry');
  },

  async paymentsSummary() {
    const r = await http.get<Envelope>(`${P}/payments/summary`);
    if ((r.linked ?? r.data?.linked) === false) return { linked: false };
    type Linked = Extract<PaymentsSummary, { linked: true }>;
    return { linked: true, owed: pick<Linked['owed']>(r, 'owed'), credit: pick<Linked['credit']>(r, 'credit') };
  },
  async listPayments({ cursor, limit = 20 }: { cursor?: string | null; limit?: number }) {
    const q = new URLSearchParams({ limit: String(limit) });
    if (cursor) q.set('cursor', cursor);
    const r = await http.get<Envelope>(`${P}/payments?${q.toString()}`);
    return {
      items: pick<SupplierPayment[]>(r, 'payments', 'items'),
      nextCursor: ((r.nextCursor ?? r.data?.nextCursor) as string | null | undefined) ?? null,
      linked: (r.linked ?? r.data?.linked) !== false,
    };
  },

  async updates() {
    const r = await http.get<Envelope>(`${P}/notifications`);
    return {
      notifications: pick<Update[]>(r, 'notifications'),
      unread: Number(r.unread ?? r.data?.unread ?? 0),
      seenAt: ((r.seenAt ?? r.data?.seenAt) as string | null | undefined) ?? null,
    };
  },
  async markUpdatesSeen() {
    await http.post(`${P}/notifications/seen`, {});
  },

  async registerPush(input) {
    await http.put(`${P}/me/push-token`, input);
  },
  async unregisterPush(token) {
    await http.del(`${P}/me/push-token`, { token });
  },
};
