/**
 * The admin's customer desk. The server lets only the admin in (protect, admin).
 *   GET   /support/admin/tickets?status=&assignee=&q=&page=      25 a page
 *   GET   /support/admin/tickets/:id
 *   POST  /support/admin/tickets/:id/reply { message, internal }  no repeat guard: lib/sendOnce
 *   PATCH /support/admin/tickets/:id { status } or { priority }
 *   GET   /reviews/admin?page=&limit=10&sortBy=&order=&status=
 *   PUT   /reviews/:id/approve · /reject                          safe to repeat
 *   GET   /stock-notifications/admin?kind=&status=&page=&limit=25
 *   GET   /stock-notifications/admin/requesters?productId=&kind=&status=&variantId=
 */
import { ApiError, type Http } from './http';

export type Ticket = {
  _id: string; reference: string; subject: string; status: string; priority: string; channel: string;
  requester: { name?: string; email?: string; phone?: string; user?: { _id: string; name: string } | null };
  assignee?: { _id: string; name: string } | null; lastMessageAt?: string; messageCount?: number; preview?: string;
  firstResponseDueAt?: string | null; firstRespondedAt?: string | null; requesterVerified?: boolean; createdAt?: string;
  order?: { _id: string; orderNumber?: string; totalAmount?: number; status?: string; createdAt?: string } | null;
  returnRequest?: { _id: string; status?: string } | null; product?: { _id: string; name: string } | null;
};
export type TicketMessage = {
  _id: string; direction: 'inbound' | 'outbound'; visibility: 'public' | 'internal'; author?: { name?: string; email?: string }; bodyText: string;
  attachments?: { publicId: string; fileName: string; url: string }[]; rejectedAttachments?: { fileName: string; reason: string }[];
  isAutoReply?: boolean; deliveryStatus?: string; createdAt: string;
};
export type TicketCounts = { open: number; unassigned: number; breached: number; awaitingCustomer: number };
export type TicketPage = { rows: Ticket[]; counts: TicketCounts | null; page: number; pages: number };
export type TicketDetail = { ticket: Ticket; messages: TicketMessage[] };

export type ReviewRow = {
  _id: string; product?: { _id: string; name: string } | null; user?: { name?: string; email?: string } | null; guestName?: string; rating: number; title?: string; comment: string;
  isApproved: boolean; isTestimonial?: boolean; isVerifiedPurchase?: boolean; createdAt: string;
};
export type ReviewTab = 'all' | 'pending' | 'approved';
export type ReviewSort = 'newest' | 'oldest' | 'highest' | 'lowest';
export type ReviewPage = { rows: ReviewRow[]; page: number; pages: number; total: number };

export type StockKind = 'restock' | 'backorder';
export type StockStatus = 'pending' | 'notified' | 'cancelled';
export type StockRow = {
  product: { _id: string; name: string; stock?: string; image?: string | null }; variantId: string | null; variantLabel: string | null; variantStock: string | null;
  count: number; firstRequestedAt: string; lastRequestedAt: string;
};
export type StockPage = { rows: StockRow[]; page: number; pages: number; total: number };
export type Requester = {
  _id: string; user?: { name?: string; email?: string; phone?: string } | null; email?: string; phone?: string; createdAt: string; notifiedAt?: string | null;
  leadId?: string | null; leadStatus?: string | null;
};

export interface AdminDeskApi {
  tickets(params: Record<string, string>, page: number): Promise<TicketPage>;
  ticket(id: string): Promise<TicketDetail>;
  reply(id: string, message: string, internal: boolean): Promise<void>;
  setTicket(id: string, change: { status: string } | { priority: string }): Promise<void>;
  reviews(tab: ReviewTab, sort: ReviewSort, page: number): Promise<ReviewPage>;
  decideReview(id: string, approve: boolean): Promise<void>;
  stock(kind: StockKind, status: StockStatus, page: number): Promise<StockPage>;
  requesters(row: Pick<StockRow, 'product' | 'variantId'>, kind: StockKind, status: StockStatus): Promise<Requester[]>;
}

const SORTS: Record<ReviewSort, string> = {
  newest: 'sortBy=createdAt&order=desc', oldest: 'sortBy=createdAt&order=asc', highest: 'sortBy=rating&order=desc', lowest: 'sortBy=rating&order=asc',
};
const ticketPath = (id: string) => `/support/admin/tickets/${encodeURIComponent(id)}`;

export function createAdminDeskApi(http: Http): AdminDeskApi {
  return {
    async tickets(params, page) {
      const r = await http.get<{ data?: Ticket[]; counts?: TicketCounts; pages?: number }>(`/support/admin/tickets?${new URLSearchParams({ ...params, page: String(page) }).toString()}`);
      return { rows: r.data ?? [], counts: r.counts ?? null, page, pages: r.pages ?? 1 };
    },
    async ticket(id) {
      const { data } = await http.get<{ data: { ticket: Ticket; messages?: TicketMessage[] } }>(ticketPath(id));
      return { ticket: data.ticket, messages: data.messages ?? [] };
    },
    async reply(id, message, internal) { await http.post(`${ticketPath(id)}/reply`, { message: message.trim(), internal }); },
    async setTicket(id, change) { await http.patch(ticketPath(id), change); },
    async reviews(tab, sort, page) {
      const r = await http.get<{ reviews?: ReviewRow[]; pagination?: { totalPages?: number; totalReviews?: number } }>(`/reviews/admin?page=${page}&limit=10&${SORTS[sort]}${tab === 'all' ? '' : `&status=${tab}`}`);
      return { rows: r.reviews ?? [], page, pages: r.pagination?.totalPages ?? 1, total: r.pagination?.totalReviews ?? 0 };
    },
    async decideReview(id, approve) { await http.put(`/reviews/${encodeURIComponent(id)}/${approve ? 'approve' : 'reject'}`, {}); },
    async stock(kind, status, page) {
      const r = await http.get<{ items?: StockRow[]; pagination?: { pages?: number; total?: number } }>(`/stock-notifications/admin?kind=${kind}&status=${status}&page=${page}&limit=25`);
      return { rows: r.items ?? [], page, pages: r.pagination?.pages ?? 1, total: r.pagination?.total ?? 0 };
    },
    async requesters(row, kind, status) {
      const p = new URLSearchParams({ productId: row.product._id, kind, status, ...(row.variantId && { variantId: row.variantId }) });
      return (await http.get<{ requesters?: Requester[] }>(`/stock-notifications/admin/requesters?${p.toString()}`)).requesters ?? [];
    },
  };
}

/** Demo data, in memory. */
export function createMockAdminDeskApi(): AdminDeskApi {
  const wait = () => new Promise((r) => setTimeout(r, 250));
  const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
  const tickets: Ticket[] = [
    { _id: 't1', reference: 'AB-1001', subject: 'Wrong size mats', status: 'new', priority: 'high', channel: 'email', requester: { name: 'Kiran', email: 'kiran@example.test' }, assignee: null, lastMessageAt: ago(3), messageCount: 1, preview: 'The mats do not fit.', firstResponseDueAt: ago(1), requesterVerified: false, createdAt: ago(3), order: { _id: 'o1', orderNumber: 'AB-5001', totalAmount: 4200, status: 'delivered', createdAt: ago(200) } },
    { _id: 't2', reference: 'AB-1002', subject: 'When will it ship?', status: 'pending_customer', priority: 'normal', channel: 'web_form', requester: { name: 'Anu', email: 'anu@example.test' }, assignee: null, lastMessageAt: ago(20), messageCount: 1, requesterVerified: true, createdAt: ago(20), firstRespondedAt: ago(19) },
  ];
  const messages: Record<string, TicketMessage[]> = {
    t1: [{ _id: 'm1', direction: 'inbound', visibility: 'public', author: { name: 'Kiran' }, bodyText: 'The mats do not fit.', createdAt: ago(3) }],
    t2: [{ _id: 'm2', direction: 'inbound', visibility: 'public', author: { name: 'Anu' }, bodyText: 'When will it ship?', createdAt: ago(20) }],
  };
  const reviews: ReviewRow[] = [
    { _id: 'r1', product: { _id: 'p1', name: 'LED fog lamp' }, user: { name: 'Anu', email: 'anu@example.test' }, rating: 5, title: 'Bright', comment: 'Easy to fit.', isApproved: false, isVerifiedPurchase: true, createdAt: ago(5) },
    { _id: 'r2', product: { _id: 'p2', name: 'Roof rack' }, guestName: 'Kiran', rating: 4, comment: 'Good quality.', isApproved: true, createdAt: ago(90) },
  ];
  const people: Requester[] = [{ _id: 'q1', user: { name: 'Anu', email: 'anu@example.test', phone: '9000000001' }, createdAt: ago(30), leadId: 'l1', leadStatus: 'new' }];
  const find = <R extends { _id: string }>(rows: R[], id: string): R => {
    const r = rows.find((x) => x._id === id);
    if (!r) throw new ApiError('Not found.', 404);
    return r;
  };
  return {
    async tickets(p) {
      await wait();
      const live = (t: Ticket) => !['resolved', 'closed'].includes(t.status);
      const q = (p.q ?? '').toLowerCase();
      const rows = tickets.filter((t) => (!p.status || (p.status === 'open' ? live(t) : t.status === p.status)) && `${t.subject} ${t.requester.name} ${t.requester.email}`.toLowerCase().includes(q));
      return { rows: rows.map((t) => ({ ...t })), page: 1, pages: 1, counts: { open: tickets.filter(live).length, unassigned: tickets.filter(live).length, breached: 1, awaitingCustomer: tickets.filter((t) => t.status === 'pending_customer').length } };
    },
    async ticket(id) { await wait(); return { ticket: { ...find(tickets, id) }, messages: [...(messages[id] ?? [])] }; },
    async reply(id, message, internal) {
      await wait();
      find(tickets, id);
      messages[id].push({ _id: `m${Date.now()}`, direction: 'outbound', visibility: internal ? 'internal' : 'public', author: { name: 'You' }, bodyText: message, createdAt: new Date().toISOString() });
    },
    async setTicket(id, change) { await wait(); Object.assign(find(tickets, id), change); },
    async reviews(tab) { await wait(); const rows = reviews.filter((r) => tab === 'all' || r.isApproved === (tab === 'approved')); return { rows: rows.map((r) => ({ ...r })), page: 1, pages: 1, total: rows.length }; },
    async decideReview(id, approve) { await wait(); find(reviews, id).isApproved = approve; },
    async stock(kind, status) {
      await wait();
      const rows: StockRow[] = status === 'pending' ? [{ product: { _id: 'p1', name: 'LED fog lamp', stock: kind === 'restock' ? 'out' : 'backorder', image: null }, variantId: null, variantLabel: null, variantStock: null, count: 1, firstRequestedAt: ago(60), lastRequestedAt: ago(30) }] : [];
      return { rows, page: 1, pages: 1, total: rows.length };
    },
    async requesters() { await wait(); return people.map((p) => ({ ...p })); },
  };
}
