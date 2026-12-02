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

export type Access = {
  /** Staff (or admin) — anyone else is told this app is for the team and signed out. */
  allowed: boolean;
  tasks: boolean;
  /** Order lists in tab order; empty = no Orders tab. */
  orderLists: OrderList[];
  websiteLeads: boolean;
  metaLeads: boolean;
  /** Quotations: sellers (GTM head + leads) and the admin. */
  quotations: boolean;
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
  /** Google reviews: GTM sends screenshots, the marketing head (and admin) checks them. */
  googleReviews: boolean;
};

export const NO_ACCESS: Access = {
  allowed: false, tasks: false, orderLists: [], websiteLeads: false, metaLeads: false, quotations: false, approvals: false, teamSummary: false,
  delays: false, payments: false, roavPoints: false, googleReviews: false,
};

export function accessFor(me: Pick<Me, 'role' | 'staff'> | null | undefined): Access {
  if (!me) return NO_ACCESS;
  if (me.role === 'admin') {
    return {
      allowed: true, tasks: true, orderLists: ['processing', 'delivered'], websiteLeads: true, metaLeads: true,
      quotations: true, approvals: true, teamSummary: true,
      delays: true, payments: true, roavPoints: false, googleReviews: true,
    };
  }
  const s = me.staff;
  if (me.role !== 'staff' || !s) return NO_ACCESS;

  const sales = s.team === 'sales';
  const seller = sales && s.canSell === true;
  const salesHead = sales && s.isHead;
  const paidTeams = s.team === 'accounts' || s.team === 'procurement' || s.team === 'operations';

  const orderLists: OrderList[] = [];
  // Sellers (GTM head + GTM leads): their own orders, and those on hold.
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
    googleReviews: sales || (s.team === 'marketing' && s.isHead),
  };
}

export const ORDER_LIST_LABELS: Record<OrderList, string> = {
  mine: 'My orders',
  on_hold: 'On hold',
  processing: 'Processing',
  delivered: 'Delivered',
};

/** "My orders" reads "Team orders" for the GTM head (the server sends the team's). */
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
