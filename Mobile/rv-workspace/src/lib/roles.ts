/**
 * What this person sees in the app — the same rules as the RV web staff panel's
 * menu (Front-end/web/src/app/team/TeamLayoutClient.tsx navFor) and the backend's
 * own checks (salesOrderService listSalesOrders / listPaidSalesOrders,
 * routes/staffLeads.js, routes/staffMetaLeads.js).
 *
 * This decides only what the app SHOWS. Every request is still checked by the
 * server; if the two ever disagree the server wins (the screen shows its 403).
 * Tested in tests/roles.test.ts.
 */
import type { Me } from '../api/types';
import type { OrderList } from '../api/orders';
import type { ReturnQueue, WorkQueue } from '../api/queues';

export type Access = {
  /** Staff (or admin) — anyone else is told this app is for the team and signed out. */
  allowed: boolean;
  tasks: boolean;
  /** Order lists in tab order; empty = no Orders tab. */
  orderLists: OrderList[];
  websiteLeads: boolean;
  metaLeads: boolean;
  /** Quotations: sellers (GTM head, leads, executives — the server's canSell) and the admin. */
  quotations: boolean;
  /** Making and editing quotations: sellers only (navFor: sales && canSell). The admin reads and decides. */
  newQuotation: boolean;
  /** Customers · B2B / B2C: accounts and the admin (the server's customerTypeService refuses everyone else). */
  customers: boolean;
  /** Past (offline) sales: accounts and sellers; the admin. The server scopes the list and sends `can.*`. */
  pastSales: boolean;
  /** Service ratings per salesperson: the GTM head and the admin (read only). */
  salesRatings: boolean;
  /** Accounts approvals (supplier payments & expenses, customer bank transfers): accounts and the admin. */
  approvals: boolean;
  /** Team summary (the team's task numbers): team heads and the admin. */
  teamSummary: boolean;
  /** My delays: what this person owns that is late, due today or pending — every team. */
  delays: boolean;
  /** Payments: my requests + raise an expense — every team (the server scopes what each may raise and see). */
  payments: boolean;
  /** My Roav Points (own incentive points, read only): GTM. */
  roavPoints: boolean;
  /** Bank transfers list, read only (navFor: accounts, or a GTM seller — who sees only their own; the server scopes it). */
  bankTransfers: boolean;
  /** Google reviews: GTM sends screenshots, the marketing head (and admin) checks them. */
  googleReviews: boolean;
  /** Website orders a GTM seller handled by phone: sellers claim, the marketing head (and admin) approves. */
  orderClaims: boolean;
  /** Order work queues (GET /staff/work?queue=): procurement To do, Deliveries, Customer decisions, Refunds. */
  workQueues: WorkQueue[];
  /** Returns tabs this person works (GET /staff/returns?queue=); empty = no Returns. */
  returnQueues: ReturnQueue[];
  /** Extra charges on paid orders: GTM sellers ask, accounts approve. */
  extraCharges: boolean;
  /** B2B / B2C · Pay later: accounts and the GTM head. */
  payLater: boolean;
  /** Suppliers directory: procurement and accounts. */
  suppliers: boolean;
  /** "Add supplier": procurement and the admin (team/suppliers canEdit; the server's mayEditSuppliers). Per-row Edit follows the server's `can.edit`. */
  supplierEdit: boolean;
  /** Supplier enquiries: procurement. */
  enquiries: boolean;
  /** Feature switches (/features/manage): the Developer head changes them; the admin sees them read-only. The server enforces both. */
  featureSwitches: boolean;
  /** Website errors: the developer team (fix + mark resolved) and the marketing team (read only; the server scopes the list and decides canResolve). */
  siteErrors: boolean;
  /** Support tickets, product reviews, stock requests, and the company pages (overview, team activity, revenue, staff, reels, press, trade price): the admin only, as on RV web. */
  adminDesk: boolean;
  /** My hot soup (what I hold that is late, GET /staff/hot-soup/me): staff only — the admin never holds soup. */
  hotSoup: boolean;
  /** Handover (someone leaving: last day, note, open work — /staff/departures): every team; the server scopes the list. */
  handover: boolean;
  /** Extra payments received outside the website (read only): accounts, the marketing team, admin (server seesReceived). */
  extraReceived: boolean;
  /** GST invoices (Zoho) — the pending list and the card on an order: accounts and the admin (server mayManage). */
  gstInvoices: boolean;
  /** Delivery fees rate card (rates only; the switches stay admin-only): procurement and the admin. */
  deliveryFees: boolean;
  /** Refunds (RV web /team/refunds): cancelled orders + returned items — accounts and the admin (server can.accounts). */
  refunds: boolean;
  /** "Pay a supplier" (goods bought, not for one order): every team that raises expenses, and the admin. */
  paySupplier: boolean;
  /** Supplier credit — what suppliers owe us (Payments → Supplier credit): accounts and procurement (server maySeeCredit). */
  supplierCredit: boolean;
  /** Supplier ratings from past orders: procurement and the admin (server supplierFeedbackService). */
  supplierRatings: boolean;
  /** Giving that feedback: procurement only. The admin reads. */
  supplierRate: boolean;
  /** Accounts' wider Payments list (To approve / With admin to pay / On hold…): accounts and the admin. */
  paymentsDesk: boolean;
  /** My profile (photo, name, phone…) — everyone who uses the panel. Change password is hidden for a company login (Me tab). */
  profile: boolean;
  /** My team + Past members (navFor: every team). The admin changes a team or role on Staff and teams (`adminDesk`). */
  myTeam: boolean;
  /** Lessons and Training (navFor: every team). The admin's own library is /admin on RV web. */
  learning: boolean;
  /** Price calculator + Shipping fee calculator: procurement (navFor) and the admin (/admin on RV web; the server allows both). */
  priceTools: boolean;
  /** Help — how to use the panel: every team. */
  help: boolean;
  /** Sprocket, the read-only assistant (navFor: every team; /admin/sprocket for the admin — the server allows staff and admin). */
  sprocket: boolean;
  /** Marketing panel (RV web /team/marketing, marketingAreas): the marketing team; the admin has the same screens under /admin (server adminOrMarketing). */
  marketing: boolean;
  /** Supplier partners (RV Partner review, RV web /team/partners): procurement and the admin (server mayReviewPartners). */
  partners: boolean;
  /** Everyone's Roav Points, view only (navFor: accounts → /team/roav-points/all; the server's everyoneViewer = accounts + admin). */
  roavPointsAll: boolean;
  /** Sales playbook (RV web /team/sales-playbook, #957): how GTM talks to customers. Static reference; GTM (+ admin to read). */
  salesPlaybook: boolean;
  // ── ops parity (RV web navFor: couriers, installers, training paths, approvals tab) ──
  /** Courier partners (RV web /team/couriers): procurement, operations, accounts; the admin. Server maySeeCouriers. */
  couriers: boolean;
  /** "Add courier partner": procurement, operations, the admin (server mayManageCouriers). Per-row Edit / Record payment follow the server's `can`. */
  courierAdd: boolean;
  /** "Installer needed" orders, and the installers on the website's installer map (RV web /team/installer-requests, /team/installers): operations and the admin (server adminOrTeams('operations')). */
  installers: boolean;
  /** Their team has steps in the installer journey, so "Installer needed" opens for them while it is switched on. */
  installerSteps: boolean;
  /** Deleting an installer: the admin only (DELETE /installers/admin/:id is admin-only). */
  installerDelete: boolean;
  /** Set up training (RV web /team/training/paths): team heads (server canManageTeam). The admin's own library is on RV web. */
  trainingPaths: boolean;
  /** The Approvals tab (RV web /team/approvals, GET /approvals/summary): accounts, every team head, the admin. The server picks the kinds. */
  approvalsTab: boolean;
  /** Follow-ups (RV web /team/follow-ups): every lead source in one place + today's target + checkout rescue. navFor: GTM only (no admin page). */
  followUps: boolean;
  /** Calls (Exotel) to the business number (navFor: GTM; /admin/calls for the admin — the server's canSeeCalls). */
  calls: boolean;
  /** Sales team report (navFor: the GTM head; /admin/sales-report — the server's maySeeTeamActivity / maySeeGtmMetrics). */
  salesReport: boolean;
  /** Sales coupons — one-time website codes (navFor: GTM sellers; the server's canSell, so not the admin). */
  salesCoupons: boolean;
  /** Sales inbox — every lead source in one WhatsApp-style list (navFor: GTM; no admin page; the server's canUseInbox). */
  salesInbox: boolean;
  /** WhatsApp chats — read and reply to customers (navFor: GTM; /admin/whatsapp-chats for the admin — the server's canSeeChats). */
  whatsappChats: boolean;
  /** Hide / unhide a chat and the "Hidden" list: the GTM head and the admin (the server's canHideChats). */
  whatsappHide: boolean;
  /** Sales calendar (RV web /team/calendar, /admin/calendar): GTM, Marketing and the admin (server calendarRole). */
  calendar: boolean;
  /** QR coupons — results, people and the QR (server canView: GTM, marketing, admin). */
  qrCoupons: boolean;
  /** Make, change, pause and stop QR campaigns (server adminOrMarketing). */
  qrEdit: boolean;
  /** Product questions — answer or hide them (navFor: GTM; the server's questionStaff = GTM + admin). */
  productQuestions: boolean;
  /** Every team's payments and customers' money, to look at only (team/payments seesEveryPayment: the Procurement head). */
  allPayments: boolean;
};

export const NO_ACCESS: Access = {
  allowed: false, tasks: false, orderLists: [], websiteLeads: false, metaLeads: false, quotations: false, approvals: false, teamSummary: false,
  delays: false, payments: false, roavPoints: false, bankTransfers: false, googleReviews: false,
  workQueues: [], returnQueues: [], extraCharges: false, payLater: false, suppliers: false, enquiries: false, siteErrors: false, featureSwitches: false, hotSoup: false,
  handover: false, extraReceived: false, gstInvoices: false, deliveryFees: false,
  refunds: false, paySupplier: false, supplierCredit: false, supplierRatings: false, supplierRate: false, paymentsDesk: false,
  newQuotation: false, customers: false, pastSales: false, salesRatings: false, supplierEdit: false,
  profile: false, myTeam: false, learning: false, priceTools: false, help: false,
  sprocket: false, marketing: false, partners: false, roavPointsAll: false, salesPlaybook: false,
  couriers: false, courierAdd: false, installers: false, installerSteps: false, installerDelete: false, trainingPaths: false, approvalsTab: false,
  followUps: false, calls: false, salesReport: false, salesCoupons: false, orderClaims: false,
  salesInbox: false, whatsappChats: false, whatsappHide: false, calendar: false, qrCoupons: false, qrEdit: false, productQuestions: false, allPayments: false, adminDesk: false,
};

export function accessFor(me: Pick<Me, 'role' | 'staff'> | null | undefined): Access {
  if (!me) return NO_ACCESS;
  if (me.role === 'admin') {
    return {
      allowed: true, tasks: true, orderLists: ['processing', 'delivered'], websiteLeads: true, metaLeads: true,
      quotations: true, approvals: true, teamSummary: true,
      delays: true, payments: true, roavPoints: false, bankTransfers: true, googleReviews: true,
      workQueues: ['procurement', 'deliveries', 'decisions', 'refunds'], returnQueues: ['all'],
      extraCharges: true, payLater: true, suppliers: true, enquiries: true, siteErrors: true, featureSwitches: true,
      // Owner's rule (2026-12): admin oversees and never holds hot soup.
      hotSoup: false,
      handover: true, extraReceived: true, gstInvoices: true, deliveryFees: true,
      refunds: true, paySupplier: true, supplierCredit: true, supplierRatings: true, supplierRate: false, paymentsDesk: true,
      newQuotation: false, customers: true, pastSales: true, salesRatings: true, supplierEdit: true,
      // The admin has no team of their own: My team, Past members, Lessons and Training are /admin pages on RV web.
      profile: true, myTeam: false, learning: false, priceTools: true, help: true,
      sprocket: true, marketing: true, partners: true, roavPointsAll: true, salesPlaybook: true,
      // Training set-up is /admin on RV web (like Lessons and Training above).
      couriers: true, courierAdd: true, installers: true, installerSteps: true, installerDelete: true, trainingPaths: false, approvalsTab: true,
      // RV web admin has Calls and Sales team report (adminNav), no Follow-ups page, and does not sell (no sales coupons).
      followUps: false, calls: true, salesReport: true, salesCoupons: false, orderClaims: true,
      // RV web admin has WhatsApp chats (/admin/whatsapp-chats) and may hide chats; the Sales inbox is a /team page only.
      salesInbox: false, whatsappChats: true, whatsappHide: true, calendar: true, qrCoupons: true, qrEdit: true, productQuestions: true, allPayments: false, adminDesk: true,
    };
  }
  const s = me.staff;
  if (me.role !== 'staff' || !s) return NO_ACCESS;

  const sales = s.team === 'sales';
  const seller = sales && s.canSell === true;
  const salesHead = sales && s.isHead;
  const paidTeams = s.team === 'accounts' || s.team === 'procurement' || s.team === 'operations';
  const team = s.team;

  const workQueues: WorkQueue[] = [];
  if (team === 'procurement') workQueues.push('procurement', 'deliveries');
  if (team === 'operations') workQueues.push('deliveries');
  // The marketing head answers out-of-stock WEBSITE orders (no seller; the server's can.decide).
  if (seller || (team === 'marketing' && s.isHead)) workQueues.push('decisions');
  if (team === 'accounts') workQueues.push('refunds');

  const returnQueues: ReturnQueue[] = [];
  if (team === 'operations') returnQueues.push('review', 'pickup', 'inspect', 'mine');
  if (team === 'procurement') returnQueues.push('supplier_pickup', 'supplier');
  if (team === 'accounts') returnQueues.push('refund');
  if (seller) returnQueues.push('mine');
  // The marketing head follows website-order returns (no seller) to call the customer (tabsFor 'website').
  if (team === 'marketing' && s.isHead) returnQueues.push('website');
  // "All returns": the three working teams and the GTM head (tabsFor 'all').
  if (paidTeams || salesHead) returnQueues.push('all');

  const orderLists: OrderList[] = [];
  // Sellers (the server's canSell): their own orders, and those on hold.
  if (seller) orderLists.push('mine', 'on_hold');
  // Paid orders being worked: accounts, procurement, operations, the GTM head.
  if (paidTeams || salesHead) orderLists.push('processing', 'delivered');

  return {
    allowed: true,
    tasks: true,
    orderLists,
    websiteLeads: sales,
    metaLeads: sales || (s.team === 'marketing' && s.isHead),
    quotations: seller,
    approvals: s.team === 'accounts',
    teamSummary: s.isHead === true,
    delays: true,
    payments: true,
    roavPoints: sales,
    bankTransfers: s.team === 'accounts' || seller,
    googleReviews: sales || (s.team === 'marketing' && s.isHead),
    orderClaims: seller || (s.team === 'marketing' && s.isHead),
    workQueues,
    returnQueues,
    extraCharges: team === 'accounts' || seller,
    payLater: team === 'accounts' || salesHead,
    suppliers: team === 'procurement' || team === 'accounts',
    enquiries: team === 'procurement',
    // Developer: every website error, to fix. Marketing: its panel's read-only list (payments / checkout / careers — the server scopes it and sends canResolve: false).
    siteErrors: team === 'developer' || team === 'marketing',
    adminDesk: false,
    featureSwitches: team === 'developer' && s.isHead === true,
    hotSoup: true,
    handover: true,
    // RV web: accounts in the team menu, the marketing team in its own panel (marketingAreas).
    extraReceived: team === 'accounts' || team === 'marketing',
    gstInvoices: team === 'accounts',
    deliveryFees: team === 'procurement',
    // RV web: the Refunds menu item is accounts' (navFor); the server's can.accounts decides.
    refunds: team === 'accounts',
    // team/payments: paysSuppliers = raisesExpenses = every team (owner, 2026-11-25).
    paySupplier: true,
    // team/payments: seesCredit.
    supplierCredit: team === 'accounts' || team === 'procurement',
    supplierRatings: team === 'procurement',
    supplierRate: team === 'procurement',
    paymentsDesk: team === 'accounts',
    newQuotation: seller,
    customers: team === 'accounts',
    pastSales: team === 'accounts' || seller,
    salesRatings: salesHead === true,
    supplierEdit: team === 'procurement',
    profile: true,
    myTeam: true,
    learning: true,
    priceTools: team === 'procurement',
    help: true,
    sprocket: true,
    marketing: team === 'marketing',
    partners: team === 'procurement',
    roavPointsAll: team === 'accounts',
    salesPlaybook: sales,
    // ── ops parity ──
    couriers: team === 'procurement' || team === 'operations' || team === 'accounts',
    courierAdd: team === 'procurement' || team === 'operations',
    installers: team === 'operations',
    installerSteps: team === 'operations' || team === 'sales' || team === 'procurement',
    installerDelete: false,
    trainingPaths: s.isHead === true,
    approvalsTab: team === 'accounts' || s.isHead === true,
    followUps: sales,
    calls: sales,
    salesReport: salesHead === true,
    salesCoupons: seller,
    salesInbox: sales,
    whatsappChats: sales,
    whatsappHide: salesHead === true,
    calendar: sales || team === 'marketing',
    qrCoupons: sales || team === 'marketing',
    qrEdit: team === 'marketing',
    productQuestions: sales,
    allPayments: team === 'procurement' && s.isHead === true,
  };
}

export const ORDER_LIST_LABELS: Record<OrderList, string> = {
  mine: 'My orders',
  on_hold: 'On hold',
  processing: 'Processing',
  delivered: 'Delivered',
};

/** "My orders" reads "Team orders" for the GTM head (the server sends the team's). */
/**
 * Who may open one order's page (orders/[id]): anyone with an order list, and
 * anyone with a work queue — the marketing head opens out-of-stock website
 * orders from "Customer decisions" (server canView: marketing head + workflow
 * orders). The screen's guard and the push/inbox router share this rule, so a
 * link the router lets through always has a screen to land on.
 */
export function canOpenOrders(access: Pick<Access, 'orderLists'> & { workQueues?: Access['workQueues'] }): boolean {
  return access.orderLists.length > 0 || (access.workQueues?.length ?? 0) > 0;
}

export function orderListLabel(list: OrderList, me: Pick<Me, 'staff'> | null | undefined): string {
  if (list === 'mine' && me?.staff?.isHead) return 'Team orders';
  return ORDER_LIST_LABELS[list];
}

/** "GTM head", "Accounts · Member", "Admin". */
export function roleLine(me: Pick<Me, 'role' | 'staff'>): string {
  if (me.role === 'admin') return 'Admin';
  const s = me.staff;
  if (!s) return '';
  return s.roleLabel || `${s.teamLabel} · ${s.isHead ? 'Head' : 'Member'}`;
}

export const WORK_QUEUE_LABELS: Record<WorkQueue, string> = {
  procurement: 'To do',
  deliveries: 'Deliveries',
  decisions: 'Customer decisions',
  refunds: 'Refunds · cancelled orders',
};

export const RETURN_QUEUE_LABELS: Record<ReturnQueue, string> = {
  review: 'To review',
  pickup: 'Pickup',
  inspect: 'Inspect',
  supplier_pickup: 'To supplier',
  refund: 'Refund due',
  supplier: 'Supplier returns',
  mine: 'Mine',
  website: 'Website orders',
  all: 'All',
};
