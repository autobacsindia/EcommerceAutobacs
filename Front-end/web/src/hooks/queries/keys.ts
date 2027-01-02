/**
 * Query-key factory — the single source of truth for TanStack Query cache keys.
 *
 * Centralising keys keeps reads and mutation-invalidations in agreement: a
 * mutation calls `queryClient.invalidateQueries({ queryKey: productKeys.lists() })`
 * and every product-list query (whatever its filters) is refreshed. The key
 * namespaces deliberately mirror the backend cache tags (products / categories /
 * …) so the two layers are mentally one system.
 */

/** Normalize search params into a stable, cache-friendly key part: sorted keys, no empties. */
export function normalizeParams(params: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of Object.keys(params).sort()) {
    const v = params[key];
    if (v !== undefined && v !== '') out[key] = v;
  }
  return out;
}

export const productKeys = {
  all: ['products'] as const,
  lists: () => [...productKeys.all, 'list'] as const,
  list: (params: Record<string, string | undefined>) =>
    [...productKeys.lists(), normalizeParams(params)] as const,
  details: () => [...productKeys.all, 'detail'] as const,
  detail: (slug: string) => [...productKeys.details(), slug] as const,
  /** `/products/offers` — a distinct namespace from `lists()` since it's a different
   * backend route with its own cache tags, not a filter on the main listing. */
  offers: () => [...productKeys.all, 'offers'] as const,
  offersPage: (page: number) => [...productKeys.offers(), page] as const,
  /** `/products/facets` — per-filter counts (e.g. categories that fit one vehicle). */
  facets: (params: Record<string, string | undefined>) =>
    [...productKeys.all, 'facets', normalizeParams(params)] as const,
};

export const categoryKeys = {
  all: ['categories'] as const,
  /** The full taxonomy list — shared by the chip strip and category-page scoping. */
  list: () => [...categoryKeys.all, 'list'] as const,
  detail: (slug: string) => [...categoryKeys.all, 'detail', slug] as const,
  products: (slug: string, params: Record<string, string | undefined>) =>
    [...categoryKeys.all, 'products', slug, normalizeParams(params)] as const,
};

export const chatKeys = {
  all: ['chat'] as const,
  /** `/chat/channels` — spaces + DMs visible to me, with unread counts. */
  channels: () => [...chatKeys.all, 'channels'] as const,
  /** `/chat/channels/:id/messages` — infinite, newest page first. */
  messages: (channelId: string) => [...chatKeys.all, 'messages', channelId] as const,
  people: () => [...chatKeys.all, 'people'] as const,
  /** `/chat/channels/:id/members` — a custom group's member list. */
  members: (channelId: string) => [...chatKeys.all, 'members', channelId] as const,
  /** `/chat/groups/deleted` — groups the company admin can bring back. */
  deletedGroups: () => [...chatKeys.all, 'deletedGroups'] as const,
  companyGroups: () => [...chatKeys.all, 'companyGroups'] as const,
  /** `/chat/channels/:id/files` — everything shared in one channel. */
  files: (channelId: string) => [...chatKeys.all, 'files', channelId] as const,
  /** `/chat/messages/:id/thread` — one thread: its root and replies. */
  thread: (rootId: string) => [...chatKeys.all, 'thread', rootId] as const,
  /** `/chat/messages/:id/seen` — "Seen by". Under the channel, so a read there refreshes them all. */
  seen: (channelId: string, messageId?: string) =>
    (messageId ? [...chatKeys.all, 'seen', channelId, messageId] : [...chatKeys.all, 'seen', channelId]) as readonly string[],
  /**
   * `/chat/search` — message text across every channel I may see.
   * The channel is part of the key: narrowing to one channel is a different
   * result set, not a filter over the all-channels one.
   */
  search: (q: string, channelId?: string | null) =>
    [...chatKeys.all, 'search', q, channelId ?? 'all'] as const,
  /** `/chat/orders/recent` — the order picker. */
  recentOrders: () => [...chatKeys.all, 'orders'] as const,
  me: () => [...chatKeys.all, 'me'] as const,
  /** `/chat/presence` — who has team chat open. */
  presence: () => [...chatKeys.all, 'presence'] as const,
  /** `/chat/starred` — my starred messages, newest first. */
  starred: () => [...chatKeys.all, 'starred'] as const,
  /** `/chat/mentions` — messages that @mention me, my team or @all, newest first. */
  mentions: () => [...chatKeys.all, 'mentions'] as const,
  /** `/chat/threads` — threads I started or replied to, newest activity first. */
  myThreads: () => [...chatKeys.all, 'my-threads'] as const,
  /** `/chat/channels/:id/pins` — a conversation's pinned messages. */
  pins: (channelId: string) => [...chatKeys.all, 'pins', channelId] as const,
};

export const brandKeys = {
  all: ['brands'] as const,
  /** `/products/brands` — every brand with its product count. */
  list: () => [...brandKeys.all, 'list'] as const,
};

export const suggestionKeys = {
  all: ['suggestions'] as const,
  query: (q: string) => [...suggestionKeys.all, q] as const,
};

export const profileKeys = {
  all: ['profile'] as const,
  me: () => [...profileKeys.all, 'me'] as const,
  verification: () => [...profileKeys.all, 'verification'] as const,
  recentOrders: () => [...profileKeys.all, 'recent-orders'] as const,
  karma: () => [...profileKeys.all, 'karma'] as const,
  karmaHistory: () => [...profileKeys.all, 'karma', 'history'] as const,
  /** `/profile` in the "My profile" form shape (`me`) — staff and customers. */
  myProfile: () => [...profileKeys.all, 'my-profile'] as const,
  /** `/staff/photos` — { userId: photoUrl } for everyone in the panels. */
  panelPhotos: () => [...profileKeys.all, 'panel-photos'] as const,
  /** `/reviews/user` — the customer's own product reviews (profile "My reviews"). */
  myReviews: () => [...profileKeys.all, 'my-reviews'] as const,
};

/** QR gift coupons. `mine` is per account, so a second person on the phone never sees the first one's. */
export const giftOfferKeys = {
  all: ['gift-offer'] as const,
  mine: (slug: string, userId?: string) => [...giftOfferKeys.all, slug, 'mine', userId] as const,
};

export const campaignKeys = {
  all: ['campaigns'] as const,
  lists: () => [...campaignKeys.all, 'list'] as const,
  /** Full campaign document for the admin editor. */
  detail: (slug: string) => [...campaignKeys.all, 'detail', slug] as const,
  /** Funnel + spend against the cap. */
  report: (slug: string) => [...campaignKeys.all, 'report', slug] as const,
  /** One page of redemptions. Keyed on the cursor so pages cache independently. */
  redemptions: (slug: string, cursor: string | null) =>
    [...campaignKeys.all, 'redemptions', slug, cursor ?? ''] as const,
  /**
   * Per-user eligibility. Keyed on cart value because the tier — and so the banner
   * copy and the savings meter — changes as the cart grows.
   */
  me: (slug: string, cartValue: number) => [...campaignKeys.all, 'me', slug, cartValue] as const,
  /**
   * One page of a campaign's allowlist. Keyed on the filters AND the cursor, so
   * scrolling caches pages independently and changing a filter starts a fresh list
   * rather than appending to the previous one.
   */
  members: (campaignId: string, filters: { status?: string; q?: string; cursor?: string | null }) =>
    [...campaignKeys.all, 'members', campaignId, filters.status ?? '', filters.q ?? '', filters.cursor ?? ''] as const,
  /** Prefix for invalidating every page of a campaign's roster after an import. */
  membersFor: (campaignId: string) => [...campaignKeys.all, 'members', campaignId] as const,
  /**
   * One page of a campaign's product-tier assignments. Keyed on the tier filter AND the
   * cursor, same reason as `members`: changing the filter must start a fresh list rather
   * than append to the previous one.
   */
  productTiers: (campaignId: string, filters: { tierCode?: string; cursor?: string | null }) =>
    [...campaignKeys.all, 'productTiers', campaignId, filters.tierCode ?? '', filters.cursor ?? ''] as const,
  /** Prefix for invalidating every page after a commit or an unassignment. */
  productTiersFor: (campaignId: string) => [...campaignKeys.all, 'productTiers', campaignId] as const,
  /** Products matching a tier's saved queries but carrying no assignment. */
  productTierDrift: (campaignId: string) => [...campaignKeys.all, 'productTierDrift', campaignId] as const,
  /**
   * What rate given products earn under the running campaign.
   *
   * Deliberately NOT keyed on the user, unlike `me`: a product's rate is a property of
   * the catalogue and the ladder, so every shopper shares one cache entry. Whether to
   * SHOW it is the per-user question, and that is `me`'s job.
   */
  productRates: (slug: string, ids: string[]) =>
    [...campaignKeys.all, 'productRates', slug, [...ids].sort().join(',')] as const,
};

/**
 * The signed-in user's own affiliate data.
 *
 * Every entry is per-user by construction — the API scopes these to `req.user` and the
 * affiliate id is never accepted from the client — so the keys carry no id. Two people
 * sharing a browser profile cannot collide because the auth cookie changes and the
 * queries are invalidated on sign-out with the rest of the session.
 */
export const affiliateKeys = {
  all: ['affiliate'] as const,
  /** Profile + balance. Null for the overwhelming majority of customers. */
  me: () => [...affiliateKeys.all, 'me'] as const,
  /** One page of the caller's own commission ledger, keyed on the cursor. */
  commissions: (cursor?: string | null) =>
    [...affiliateKeys.all, 'commissions', cursor ?? ''] as const,
  /**
   * ADMIN: everyone currently owed at least the minimum payout.
   *
   * Under `affiliate` rather than `adminKeys` so building a batch — which changes who is
   * owed what — can invalidate this and the affiliate's own view with one prefix.
   */
  payoutQueue: (params: Record<string, string> = {}) => [...affiliateKeys.all, 'payout-queue', params] as const,
};

export const adminKeys = {
  all: ['admin'] as const,
  /** Prefix for every list of a resource — use to invalidate all pages/filters at once. */
  resource: (resource: string) => [...adminKeys.all, resource] as const,
  list: (resource: string, params: Record<string, string | undefined>) =>
    [...adminKeys.resource(resource), normalizeParams(params)] as const,
  /** Header counters (pending orders / revenue) — polled, shared by every admin screen. */
  stats: () => [...adminKeys.all, 'stats'] as const,
  /** Company revenue page (panel + Zoho) and its held-back invoice list. */
  companyRevenueAll: () => [...adminKeys.all, 'company-revenue'] as const,
  companyRevenue: (period: string) => [...adminKeys.companyRevenueAll(), period] as const,
  companySales: (period: string, source: string) => [...adminKeys.companyRevenueAll(), 'sales', period, source] as const,
  unbilled: (state: string, period: string) => [...adminKeys.companyRevenueAll(), 'unbilled', state, period] as const,
  zohoInvoicesAll: () => [...adminKeys.all, 'zoho-invoices'] as const,
  zohoInvoices: (state: string) => [...adminKeys.zohoInvoicesAll(), state] as const,
  /** GTM head + leads an order can be credited to ("Sold by"). */
  sellers: () => [...adminKeys.all, 'sellers'] as const,
};

/**
 * Staff panel (/team). Every list is scoped server-side to the caller's team (and,
 * for a sales member, to their own orders), so the keys carry no user id.
 */
export const staffKeys = {
  all: ['staff'] as const,
  /** `/staff/office-hours` — the company's hours by date. */
  officeHours: () => [...staffKeys.all, 'office-hours'] as const,
  /** Every sales-order list (own / team / paid) — invalidate after create, re-link or cancel. */
  orders: () => [...staffKeys.all, 'orders'] as const,
  salesOrders: () => [...staffKeys.orders(), 'sales'] as const,
  /** The seller's list (view 'active' or the orders parked "On hold"), with its search / filters / sort. */
  salesOrderList: (params: Record<string, string>) => [...staffKeys.salesOrders(), params] as const,
  /** The sales lists' "Salesman" choices (the head / admin; empty for a seller). */
  salesFilterOptions: () => [...staffKeys.all, 'sales-filter-options'] as const,
  /**
   * The paid-order lists. `stage` keeps "Order processing" and "Delivered" in
   * separate cache entries — they are different server queries, and an action
   * that delivers an order has to move it between the two. Both sit under
   * orders(), so the existing `invalidateQueries(staffKeys.orders())` after any
   * workflow action already refreshes them.
   */
  paidOrders: (stage?: 'processing' | 'delivered', filters: object = {}) =>
    [...staffKeys.orders(), 'paid', stage ?? 'all', filters] as const,
  /** QR coupon campaigns (Marketing runs them, Sales sees the results). One prefix refreshes all three reads. */
  qrCampaigns: () => [...staffKeys.all, 'qr-campaigns'] as const,
  qrSummary: (id: string) => [...staffKeys.qrCampaigns(), id, 'summary'] as const,
  qrRegistrations: (id: string, search: string, show = '') => [...staffKeys.qrCampaigns(), id, 'registrations', search, show] as const,
  /** The signed-in GTM seller's one-time coupons (GTM panel → Coupons). Invalidate after making one. */
  salesCoupons: () => [...staffKeys.all, 'sales-coupons'] as const,
  /**
   * "Customer needs an installer". Beside orders(), not under it: a stock or parcel
   * action must not refetch it (the card refreshes the order lists' markers itself).
   */
  orderInstallers: () => [...staffKeys.all, 'order-installer'] as const,
  lifeCycle: (orderId: string) => [...staffKeys.all, 'life-cycle', orderId] as const,
  customerCalls: () => [...staffKeys.all, 'customer-calls'] as const,
  orderInstaller: (orderId: string) => [...staffKeys.orderInstallers(), orderId] as const,
  installerMessage: () => [...staffKeys.all, 'installer-message'] as const,
  installerRequests: (params?: Record<string, string>) => [...staffKeys.all, 'installer-requests', ...(params ? [params] : [])] as const,
  listedInstallers: (q: string) => [...staffKeys.all, 'listed-installers', q.toLowerCase()] as const,
  salesProducts: (q: string) => [...staffKeys.all, 'sales-products', q.trim().toLowerCase()] as const,
  /**
   * Bank transfers waiting for / checked by accounts. Under orders(): confirming one
   * pays its order, so the order lists must refresh with it (and the other way round).
   */
  bankTransfers: (params: Record<string, string>) => [...staffKeys.orders(), 'bank-transfers', params] as const,
  bankTransferFilterOptions: () => [...staffKeys.orders(), 'bank-transfers', 'filter-options'] as const,
  /** One transfer's details popup. Under orders(), so confirming or rejecting refreshes it too. */
  bankTransferDetails: (id: string) => [...staffKeys.orders(), 'bank-transfer-details', id] as const,
  /** One sales order (its payment requests). Under orders(), so list invalidation refreshes it too. */
  salesOrder: (id: string) => [...staffKeys.orders(), 'sales-order', id] as const,
  /** GTM quotations — invalidate after create, edit, cancel or accept. */
  quotations: () => [...staffKeys.all, 'quotations'] as const,
  quotationList: (params: Record<string, string>) => [...staffKeys.quotations(), 'list', params] as const,
  quotation: (id: string) => [...staffKeys.quotations(), 'one', id] as const,
  /** A lead's quotations (under quotations(), so a new quotation refreshes them). */
  leadQuotations: (kind: string, id: string) => [...staffKeys.quotations(), 'lead', kind, id] as const,
  /** "Make a quote" on a lead: what the form starts with. */
  leadQuotePrefill: (kind: string, id: string) => [...staffKeys.all, 'lead-quote-prefill', kind, id] as const,
  /** "Quotes to chase" — under quotations(), so an edit / hold / accept refreshes it too. */
  quotationChase: () => [...staffKeys.quotations(), 'chase'] as const,
  /** Team workflow — invalidate `orders()` after any action, since one action moves an order between lists. */
  workQueue: (queue: string, filters: object = {}) => [...staffKeys.orders(), 'work', queue, filters] as const,
  workOrder: (id: string) => [...staffKeys.orders(), 'work-order', id] as const,
  /** The uploaded GST invoice on one order (accounts / admin). */
  gstInvoice: (id: string) => [...staffKeys.all, 'gst-invoice', id] as const,
  orderWhatsApp: (id: string) => [...staffKeys.all, 'order-whatsapp', id] as const,
  /** "Dispatched, invoice not uploaded" (show = missing | unsent). */
  gstInvoicesPending: (show: string) => [...staffKeys.all, 'gst-invoices-pending', show] as const,
  /** Returns in the team panel — invalidate `returns()` after any return action. */
  returns: () => [...staffKeys.all, 'returns'] as const,
  returnList: (queue: string, params: Record<string, string> = {}) => [...staffKeys.returns(), 'list', queue, params] as const,
  /** The admin's "customer refunds waiting for you to pay" notice (the `payout` queue's count). */
  returnPayoutNotice: () => [...staffKeys.returns(), 'payout-notice'] as const,
  returnOne: (id: string) => [...staffKeys.returns(), 'one', id] as const,
  returnPreview: (id: string, choices: object = {}) => [...staffKeys.returns(), 'preview', id, choices] as const,
  suppliersOwe: (params: Record<string, string> = {}) => [...staffKeys.returns(), 'owed', params] as const,
  returnOptions: (orderId: string) => [...staffKeys.returns(), 'options', orderId] as const,
  /** A customer's saved bank account, as seen from one quotation / order (masked). */
  /** The GTM leads sheet — invalidate `leads()` after a follow-up, release or reassign. */
  leads: () => [...staffKeys.all, 'leads'] as const,
  /** Follow-ups → Website → Rescue (unpaid website checkouts). Invalidate after a send. */
  checkoutRescue: () => [...staffKeys.all, 'checkout-rescue'] as const,
  leadList: (params: Record<string, string> = {}) => [...staffKeys.leads(), 'list', params] as const,
  leadOne: (id: string) => [...staffKeys.leads(), 'one', id] as const,
  leadPeople: () => [...staffKeys.leads(), 'people'] as const,
  /** The Meta leads tab (rows from the sales lead sheet) — invalidate after an edit. */
  metaLeads: () => [...staffKeys.all, 'meta-leads'] as const,
  metaLeadList: (params: Record<string, string> = {}) => [...staffKeys.metaLeads(), 'list', params] as const,
  metaLeadOne: (id: string) => [...staffKeys.metaLeads(), 'one', id] as const,
  metaLeadPeople: () => [...staffKeys.metaLeads(), 'people'] as const,
  metaLeadActivity: (days: number) => [...staffKeys.metaLeads(), 'activity', days] as const,
  /** Customer WhatsApp chats (the assistant's conversations) — invalidate after Pause / Resume. */
  whatsappChats: () => [...staffKeys.all, 'whatsapp-chats'] as const,
  whatsappChatLists: () => [...staffKeys.whatsappChats(), 'list'] as const,
  whatsappChatList: (filter: string, search = '') => [...staffKeys.whatsappChatLists(), filter, search] as const,
  whatsappChat: (phone: string) => [...staffKeys.whatsappChats(), 'one', phone] as const,
  whatsappChatSummary: () => [...staffKeys.whatsappChats(), 'summary'] as const,
  whatsappTemplates: () => [...staffKeys.whatsappChats(), 'templates'] as const,
  whatsappPeople: () => [...staffKeys.whatsappChats(), 'people'] as const,
  /** The GTM sales inbox (every lead source in one list) — invalidated with any lead change. */
  instagramChats: () => [...staffKeys.all, 'instagram-chats'] as const,
  instagramChat: (id: string) => [...staffKeys.instagramChats(), 'one', id] as const,
  instagramSummary: () => [...staffKeys.instagramChats(), 'summary'] as const,
  instagramPeople: () => [...staffKeys.instagramChats(), 'people'] as const,
  salesInbox: () => [...staffKeys.all, 'sales-inbox'] as const,
  salesInboxList: (tab: string, view: string, q: string) => [...staffKeys.salesInbox(), 'list', tab, view, q] as const,
  salesInboxCounts: () => [...staffKeys.salesInbox(), 'counts'] as const,
  /** One delivered order's WhatsApp review request (sent by whom, or why it can't go). */
  reviewWhatsApp: (orderId: string) => [...staffKeys.salesInbox(), 'review-whatsapp', orderId] as const,
  /** Review asked / delivered, last 30 days (Sales team report). */
  reviewAskStats: () => [...staffKeys.salesInbox(), 'review-stats'] as const,
  /** Customer phone calls (Exotel) — invalidate after "Called back". */
  calls: () => [...staffKeys.all, 'calls'] as const,
  callList: (params: Record<string, string> = {}) => [...staffKeys.calls(), 'list', params] as const,
  callSummary: () => [...staffKeys.calls(), 'summary'] as const,
  callPeople: () => [...staffKeys.calls(), 'people'] as const,
  /** Calls ringing now, and who in sales can take one. */
  callReport: (from: string, to: string) => [...staffKeys.calls(), 'report', from, to] as const,
  liveCalls: () => [...staffKeys.calls(), 'live'] as const,
  callAvailability: () => [...staffKeys.calls(), 'availability'] as const,
  /** The sales calendar: invalidate `calendar()` after any change made from it. */
  calendar: () => [...staffKeys.all, 'calendar'] as const,
  calendarMonth: (from: string, to: string) => [...staffKeys.calendar(), 'days', from, to] as const,
  calendarItem: (key: string) => [...staffKeys.calendar(), 'item', key] as const,
  calendarLeadSearch: (q: string) => [...staffKeys.calendar(), 'lead-search', q] as const,
  /** The company calendar sits under `calendar()`: a sales change made from it refreshes both. */
  companyDays: () => [...staffKeys.calendar(), 'company', 'days'] as const,
  companySearch: (q: string) => [...staffKeys.calendar(), 'company', 'search', q] as const,
  companyCalendar: (from: string, to: string) => [...staffKeys.calendar(), 'company', 'days', from, to] as const,
  companyEvent: (id: string) => [...staffKeys.calendar(), 'company', 'event', id] as const,
  companyEventHistory: (id: string) => [...staffKeys.calendar(), 'company', 'history', id] as const,
  companyHistory: () => [...staffKeys.calendar(), 'company', 'history-all'] as const,
  companyClashes: (ask: string) => [...staffKeys.calendar(), 'company-clashes', ask] as const,
  companyAvailability: (ask: string) => [...staffKeys.calendar(), 'company-availability', ask] as const,
  companyHolidays: (year: string) => [...staffKeys.calendar(), 'company', 'holidays', year] as const,
  companyPeople: () => [...staffKeys.all, 'company-calendar-people'] as const,
  /** GTM activity + the daily follow-up target — invalidate after a follow-up, message or call tap. */
  salesActivity: () => [...staffKeys.all, 'sales-activity'] as const,
  salesActivityMe: () => [...staffKeys.salesActivity(), 'me'] as const,
  salesActivityTeam: (from: string, to: string) => [...staffKeys.salesActivity(), 'team', from, to] as const,
  salesMonth: () => [...staffKeys.salesActivity(), 'month'] as const,
  salesTarget: () => [...staffKeys.salesActivity(), 'target'] as const,
  leadOnCall: () => [...staffKeys.salesActivity(), 'on-call'] as const,
  gtmMetrics: (days: number) => [...staffKeys.salesActivity(), 'gtm-metrics', days] as const,
  /** Weekly role scorecard (read-only). */
  scorecard: (week: string, team: string) => [...staffKeys.all, 'scorecard', week, team] as const,
  customerBanks: () => [...staffKeys.all, 'customer-bank'] as const,
  customerBank: (kind: string, id: string) => [...staffKeys.customerBanks(), kind, id] as const,
};

/**
 * `/staff/past-sales/*` — sales made in the store / by phone before the website.
 * Invalidate `all` after any add, edit, delete, restore or upload: totals and the
 * list both move.
 */
export const pastSaleKeys = {
  all: [...staffKeys.all, 'past-sales'] as const,
  list: (filters: object) => [...pastSaleKeys.all, 'list', filters] as const,
  totals: (filters: object) => [...pastSaleKeys.all, 'totals', filters] as const,
  one: (id: string) => [...pastSaleKeys.all, 'one', id] as const,
  sellers: () => [...pastSaleKeys.all, 'sellers'] as const,
  products: (q: string) => [...pastSaleKeys.all, 'products', q.trim().toLowerCase()] as const,
};

/** `/staff/tasks/*` — tasks given to people in the panel. Invalidate `all` after any change. */
export const lessonKeys = {
  all: [...staffKeys.all, 'lessons'] as const,
  lists: () => [...lessonKeys.all, 'list'] as const,
  list: (filters: object) => [...lessonKeys.lists(), filters] as const,
  one: (id: string) => [...lessonKeys.all, 'one', id] as const,
  progress: (id: string) => [...lessonKeys.all, 'progress', id] as const,
  meta: () => [...lessonKeys.all, 'meta'] as const,
};

/** Staff problems: what people ran into, what they tried, how they solved it. */
export const problemKeys = {
  all: [...staffKeys.all, 'problems'] as const,
  lists: () => [...problemKeys.all, 'list'] as const,
  list: (filters: object) => [...problemKeys.lists(), filters] as const,
  one: (id: string) => [...problemKeys.all, 'one', id] as const,
  meta: () => [...problemKeys.all, 'meta'] as const,
};

export const handoverKeys = {
  all: [...staffKeys.all, 'handover'] as const,
  list: () => [...handoverKeys.all, 'list'] as const,
  mine: () => [...handoverKeys.all, 'mine'] as const,
  one: (id: string) => [...handoverKeys.all, 'one', id] as const,
  work: (id: string) => [...handoverKeys.all, 'work', id] as const,
  people: () => [...handoverKeys.all, 'people'] as const,
};

export const pastMemberKeys = {
  all: [...staffKeys.all, 'past-members'] as const,
  list: (team: string) => [...pastMemberKeys.all, 'list', team] as const,
  one: (id: string) => [...pastMemberKeys.all, 'one', id] as const,
  tasks: (id: string) => [...pastMemberKeys.all, 'tasks', id] as const,
  orders: (id: string) => [...pastMemberKeys.all, 'orders', id] as const,
  notes: (id: string) => [...pastMemberKeys.all, 'notes', id] as const,
};

export const trainingKeys = {
  all: [...staffKeys.all, 'training'] as const,
  meta: () => [...trainingKeys.all, 'meta'] as const,
  lists: () => [...trainingKeys.all, 'list'] as const,
  list: (filters: object) => [...trainingKeys.lists(), filters] as const,
  one: (id: string) => [...trainingKeys.all, 'one', id] as const,
  paths: () => [...trainingKeys.all, 'paths'] as const,
  path: (id: string) => [...trainingKeys.all, 'path', id] as const,
  lessonOptions: (team: string) => [...trainingKeys.all, 'lesson-options', team] as const,
};

export const taskKeys = {
  all: [...staffKeys.all, 'tasks'] as const,
  lists: () => [...taskKeys.all, 'list'] as const,
  list: (filters: object) => [...taskKeys.lists(), filters] as const,
  /** "My month" (MonthView.tsx): under lists(), so every task change refreshes it too. */
  month: (params: object) => [...taskKeys.lists(), 'month', params] as const,
  one: (id: string) => [...taskKeys.all, 'one', id] as const,
  comments: (id: string) => [...taskKeys.all, 'comments', id] as const,
  /** The sub-tasks listed under one task. */
  subtasks: (id: string) => [...taskKeys.all, 'subtasks', id] as const,
  /** The links on tasks: `allLinks()` is every task's, `links(id)` one task's. */
  allAssignedComments: () => [...taskKeys.all, 'assigned-comments'] as const,
  assignedComments: (state: string) => [...taskKeys.allAssignedComments(), state] as const,
  overview: (team: string) => [...taskKeys.all, 'overview', team] as const,
  allLinks: () => [...taskKeys.all, 'links'] as const,
  links: (id: string) => [...taskKeys.allLinks(), id] as const,
  assignees: () => [...taskKeys.all, 'assignees'] as const,
  /** The page header's late / due-today counts. */
  summary: () => [...taskKeys.all, 'summary'] as const,
  /** The admin's due-date rules (how far ahead each priority may be due). */
  rules: () => [...taskKeys.all, 'rules'] as const,
  /** Your late tasks still waiting for a reason (the "why is this late?" pop-up). */
  lateMine: () => [...taskKeys.all, 'late-mine'] as const,
  /** The Inbox: what happened on your tasks. `state` is 'all' or 'unread'. */
  inboxes: () => [...taskKeys.all, 'inbox'] as const,
  inbox: (state: string) => [...taskKeys.inboxes(), state] as const,
  /** Your running timer (one at a time, across all tasks). */
  timer: () => [...taskKeys.all, 'timer'] as const,
  /** The time logged on tasks: `times()` is every task's, `time(id)` one task's. */
  times: () => [...taskKeys.all, 'time'] as const,
  time: (id: string) => [...taskKeys.times(), id] as const,
  /** A team's folders and lists (with open-task counts): `spaces()` is every team's. */
  spaces: () => [...taskKeys.all, 'space'] as const,
  space: (team: string) => [...taskKeys.spaces(), team] as const,
  /** Projects: `projects()` is every project read (lists, one project, the picker). */
  projects: () => [...taskKeys.all, 'projects'] as const,
  projectList: (state: string) => [...taskKeys.projects(), 'list', state] as const,
  project: (id: string) => [...taskKeys.projects(), 'one', id] as const,
  /** Job templates for the New project form (saved from a project). */
  jobTemplates: () => [...taskKeys.projects(), 'templates'] as const,
  projectPick: () => [...taskKeys.projects(), 'pick'] as const,
  /** One project's Money box (its linked payments and the server's totals). */
  projectMoney: (id: string) => [...taskKeys.projects(), 'money', id] as const,
  /** One project's Updates feed (words, photos, videos), newest first. */
  projectUpdates: (id: string) => [...taskKeys.projects(), 'updates', id] as const,
  /** One task's Reimbursements box (its linked payments and the server's totals). */
  taskMoney: (id: string) => [...taskKeys.all, 'money', id] as const,
  /** The Details forms (static per deploy) and the owner's daily reminder. */
  projectTemplates: () => [...taskKeys.all, 'projectTemplates'] as const,
  projectReminder: () => [...taskKeys.all, 'projectReminder'] as const,
  /** Admin → Slip templates (every template, deleted ones too). */
  slipTemplates: () => [...taskKeys.all, 'slipTemplates'] as const,
};

/** `/admin/team-activity/*` — the admin's read-only view of the order workflow. */
export const teamActivityKeys = {
  all: ['team-activity'] as const,
  waiting: () => [...teamActivityKeys.all, 'waiting'] as const,
  performance: (days: number) => [...teamActivityKeys.all, 'performance', days] as const,
  order: (orderId: string) => [...teamActivityKeys.all, 'order', orderId] as const,
};

/** `/surveys/year-end-2026/results` — the admin's anonymous staff-survey results. */
export const staffSurveyKeys = {
  all: ['staff-survey'] as const,
  results: () => [...staffSurveyKeys.all, 'results'] as const,
};

/** `/push/devices` — the admin's "who has pop-ups working". */
export const pushDeviceKeys = {
  all: ['push-devices'] as const,
};

/** `/staff/attribution/*` — crediting a paid website order to a salesman (admin, marketing). */
export const attributionKeys = {
  all: ['attribution'] as const,
  lists: () => [...attributionKeys.all, 'list'] as const,
  order: (orderId: string) => [...attributionKeys.all, 'order', orderId] as const,
  sellers: () => [...attributionKeys.all, 'sellers'] as const,
};

/** `/admin/overview` — the admin's Company overview (teams, money waiting, activity). */
export const overviewKeys = { all: ['admin-overview'] as const };
/** One order's price corrections (GET /staff/orders/:id/price-corrections). */
/** Changing an out-of-stock product on an order (GET /staff/orders/:id/product-changes). */
export const productChangeKeys = {
  all: ['product-changes'] as const,
  forOrder: (orderId: string) => ['product-changes', 'order', orderId] as const,
  search: (q: string) => ['product-changes', 'search', q] as const,
};
export const priceCorrectionKeys = {
  all: ['price-corrections'] as const,
  forOrder: (orderId: string) => ['price-corrections', 'order', orderId] as const,
  /** GET /staff/price-corrections?tab=approval — the queue across orders (Approvals tab). */
  approvalQueue: () => ['price-corrections', 'queue', 'approval'] as const,
};
/** Admin → Payments → "To pay": everything the admin has to pay (GET /admin/to-pay). */
export const toPayKeys = {
  all: ['admin-to-pay'] as const,
  list: (type: string = '') => ['admin-to-pay', 'list', type] as const,
};

// A customer's own returns, per order (the tracker on the order page).
export const customerReturnKeys = {
  all: ['customer-returns'] as const,
  forOrder: (orderId: string) => ['customer-returns', 'order', orderId] as const,
};

/** `/notifications/summary` — what is waiting on me, for the header bell. */
/** Accounts → Approvals inbox (components/payments/ApprovalsInbox.tsx). */
export const approvalKeys = {
  all: ['approvals'] as const,
  supplierChanges: () => [...approvalKeys.all, 'supplier-changes'] as const,
  /** GET /approvals/summary — the Approvals tab's sections and counts. */
  summary: () => [...approvalKeys.all, 'summary'] as const,
};

export const notificationKeys = { all: ['notifications'] as const, summary: () => ['notifications', 'summary'] as const };

export const paymentConfigKeys = {
  all: ['payment-config'] as const,
  /** `/payment-config/razorpay` — the public key id checkout and the EMI widget share. */
  razorpay: () => [...paymentConfigKeys.all, 'razorpay'] as const,
};

/** Customer ratings of the sale/service on an order (`/order-ratings/*`). */
export const orderRatingKeys = {
  all: ['order-ratings'] as const,
  link: (token: string) => [...orderRatingKeys.all, 'link', token] as const,
  mine: (orderId: string) => [...orderRatingKeys.all, 'mine', orderId] as const,
  panelOrder: (orderId: string) => [...orderRatingKeys.all, 'panel-order', orderId] as const,
  monthly: (month: string) => [...orderRatingKeys.all, 'monthly', month] as const,
};

/** Roav Points (`/incentives/*`) — sales incentive months, rules and the champion banner. */
export const incentiveKeys = {
  all: ['incentives'] as const,
  me: (month: string) => ['incentives', 'me', month] as const,
  myOrders: (month: string, cursor: string) => ['incentives', 'me', month, 'orders', cursor] as const,
  myRatings: (month: string) => ['incentives', 'me', month, 'ratings'] as const,
  myTotals: (month: string) => ['incentives', 'me', month, 'totals'] as const,
  calculator: (query: string) => ['incentives', 'me', 'calculator', query] as const,
  entries: (query: string) => ['incentives', 'entries', query] as const,
  entriesTotals: (query: string) => ['incentives', 'entries', 'totals', query] as const,
  myReviews: (month: string) => ['incentives', 'me', month, 'reviews'] as const,
  team: (month: string) => ['incentives', 'team', month] as const,
  teamPoints: (month: string) => ['incentives', 'team', month, 'points'] as const,
  month: (month: string) => ['incentives', 'month', month] as const,
  months: () => ['incentives', 'months'] as const,
  rows: (earnerKey: string, month: string) => ['incentives', 'rows', earnerKey, month] as const,
  rules: () => ['incentives', 'rules'] as const,
  champion: () => ['incentives', 'champion'] as const,
};

/** Procurement's supplier price enquiries (components/procurement/enquiry.ts). */
export const supplierEnquiryKeys = {
  all: ['supplier-enquiries'] as const,
  list: (params: Record<string, string>) => [...supplierEnquiryKeys.all, 'list', params] as const,
  detail: (id: string) => [...supplierEnquiryKeys.all, 'detail', id] as const,
  products: (q: string) => [...supplierEnquiryKeys.all, 'products', q] as const,
};

/** The courier list (GET /orders/tracking/carriers) — lib/deliveryPartners.ts. */
export const trackingKeys = {
  carriers: () => ['tracking', 'carriers'] as const,
};

/** Customer product questions (`/product-questions/*`) — the admin answer queue. */
export const productQuestionKeys = {
  all: ['product-questions'] as const,
  admin: (status: string) => ['product-questions', 'admin', status] as const,
};

/** "Was this helpful?" results (`/helpful/*`) — staff read only. */
export const helpfulKeys = {
  summary: () => ['helpful', 'summary'] as const,
  comments: () => ['helpful', 'comments'] as const,
};

/** Website orders GTM claims (`/order-claims/*`) — the seller's list and the approval queue. */
export const orderClaimKeys = {
  policy: () => ['order-claims', 'policy'] as const,
  lists: () => ['order-claims', 'list'] as const,
  list: (mode: string, status: string) => ['order-claims', 'list', mode, status] as const,
  orders: (id: string, search: string) => ['order-claims', 'orders', id, search] as const,
};

/** Google review bonus (`/google-reviews/*`) — salesperson submissions and the review queue. */
export const googleReviewKeys = {
  all: ['google-reviews'] as const,
  policy: () => ['google-reviews', 'policy'] as const,
  mine: (status: string) => ['google-reviews', 'mine', status] as const,
  queue: (status: string) => ['google-reviews', 'queue', status] as const,
  detail: (id: string) => ['google-reviews', 'detail', id] as const,
};

/** Delivery fees (`/delivery-fees/*`) — public on/off + offer flag, admin rate card, remote PINs. */
export const deliveryFeeKeys = {
  all: ['delivery-fees'] as const,
  public: () => ['delivery-fees', 'public'] as const,
  admin: () => ['delivery-fees', 'admin'] as const,
  staff: () => ['delivery-fees', 'staff'] as const,
  remotePins: (prefix: string) => ['delivery-fees', 'remote-pins', prefix] as const,
  /** Product cards' Black Friday fee waiver, per sorted id list. */
  cardWaivers: (ids: string[]) => ['delivery-fees', 'card-waivers', [...ids].sort().join(',')] as const,
  /** Delivery window per product (PDP + cards), per sorted id list. */
  estimates: (ids: string[]) => ['delivery-fees', 'estimates', [...ids].sort().join(',')] as const,
};

/** Shoppable reels (`/reels/*`, `/admin/reels/*`) — the staff review queue by status tab. */
export const reelKeys = {
  all: ['reels'] as const,
  /** Prefix for every admin list — approve/reject/remove/upload invalidate all tabs at once. */
  admin: () => ['reels', 'admin'] as const,
  adminList: (status: string) => ['reels', 'admin', status] as const,
};

/** Accounts' customer list: business (B2B) / personal (B2C) accounts (`/staff/customers`). */
export const customerTypeKeys = {
  all: ['customer-types'] as const,
  list: (filter: string, q: string) => ['customer-types', 'list', filter, q] as const,
  one: (id: string) => ['customer-types', 'one', id] as const,
};

/** Sprocket, the staff AI assistant. Per person; `all` refreshes every read. */
export const sprocketKeys = {
  all: ['sprocket'] as const,
  status: () => ['sprocket', 'status'] as const,
  briefing: () => ['sprocket', 'briefing'] as const,
  conversation: () => ['sprocket', 'conversation'] as const,
  facts: () => ['sprocket', 'facts'] as const,
};

/** Feature switches (`/features/*`): the Developer head's page, and each app reading its own. */
export const featureKeys = {
  all: ['features'] as const,
  manage: () => ['features', 'manage'] as const,
  app: (app: string) => ['features', 'app', app] as const,
};
