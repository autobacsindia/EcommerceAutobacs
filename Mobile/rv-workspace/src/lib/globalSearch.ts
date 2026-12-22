/**
 * One search box for orders, leads, customers, tasks and quotations.
 *
 * There is no new server search: each group asks the list endpoints the app's own
 * pages use, with their own `q`, and reads ONE page (never more). Which lists a
 * person is asked for follows lib/roles.ts and the feature switches; the server
 * still checks every request itself. A group whose lists all fail says so on its
 * own; one that half worked shows what it found.
 *
 * No React here: tests/globalSearch.test.ts.
 */
import type { Href } from 'expo-router';
import type { LeadsApi } from '../api/leads';
import type { MarketingApi } from '../api/marketing';
import type { OrdersApi } from '../api/orders';
import type { SalesApi } from '../api/sales';
import type { TasksApi } from '../api/tasks';
import type { WorkApi } from '../api/work';
import type { OrderRow } from '../api/types';
import { formatDay } from './dates';
import { rupees, statusLabel } from './format';
import type { Access } from './roles';

export type SearchApis = {
  orders: Pick<OrdersApi, 'list'>;
  leads: Pick<LeadsApi, 'websiteList' | 'metaList'>;
  sales: Pick<SalesApi, 'customers'>;
  tasks: Pick<TasksApi, 'myTasks'>;
  work: Pick<WorkApi, 'quotations'>;
  marketing: Pick<MarketingApi, 'orders'>;
};

export type Hit = { key: string; title: string; sub: string; href: Href };
export type Found = { hits: Hit[]; more: boolean };
type Source = (api: SearchApis, q: string) => Promise<Found>;
export type SearchGroupId = 'orders' | 'leads' | 'customers' | 'tasks' | 'quotations';
export type SearchGroup = { id: SearchGroupId; title: string; icon: string; sources: Source[] };

export const MIN_CHARS = 2;
/** Shown per group before "Show all". */
export const GROUP_SHOW = 5;
const CUSTOMER_LIMIT = 10;

const line = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(' · ');

const orderHit = (o: OrderRow, list: 'processing' | 'mine'): Hit => ({
  key: o.id,
  title: line(o.orderNumber, o.customer.name),
  sub: line(rupees(o.totalAmount), o.workflowSummary || statusLabel(o.status), o.shippingAddress?.city),
  href: { pathname: '/orders/[id]', params: { id: o.id, list } },
});

// Every paid order, whatever its stage: the teams that work on orders.
const paidOrders: Source = async (api, q) => {
  const p = await api.orders.list('processing', { q, anyStage: true });
  return { hits: p.orders.map((o) => orderHit(o, 'processing')), more: !!p.nextCursor };
};
const sellerOrders = (list: 'mine' | 'on_hold'): Source => async (api, q) => {
  const p = await api.orders.list(list, { q });
  return { hits: p.orders.map((o) => orderHit(o, 'mine')), more: !!p.nextCursor };
};
/** The marketing team only looks at orders: its hit opens that list, filled in. */
const siteOrders: Source = async (api, q) => {
  const p = await api.marketing.orders({ page: 1, search: q });
  return {
    hits: p.orders.map((o) => ({
      key: o._id,
      title: line(o.orderNumber, o.user?.name),
      sub: line(rupees(o.totalAmount), statusLabel(o.status)),
      href: { pathname: '/marketing/orders', params: { q: o.orderNumber } },
    })),
    more: p.pages > 1,
  };
};
const websiteLeads: Source = async (api, q) => {
  const p = await api.leads.websiteList({ view: 'all', status: 'all', q });
  return {
    hits: p.leads.map((l) => ({
      key: `lead:${l.id}`,
      title: l.name || 'No name',
      sub: line('Website', l.detail.productName, l.followUpStatus?.label, l.followingUp?.name),
      href: { pathname: '/leads/[id]', params: { id: l.id } },
    })),
    more: !!p.nextCursor,
  };
};
const metaLeads: Source = async (api, q) => {
  const p = await api.leads.metaList({ view: 'all', q });
  return {
    hits: p.leads.map((l) => ({
      key: `meta:${l.id}`,
      title: l.name || 'No name',
      sub: line('Meta', l.product, l.followUpStatus?.label, l.followingUp?.name),
      href: { pathname: '/meta-leads/[id]', params: { id: l.id } },
    })),
    more: !!p.nextCursor,
  };
};
const customers: Source = async (api, q) => {
  const p = await api.sales.customers({ filter: 'all', q, limit: CUSTOMER_LIMIT });
  return {
    hits: p.customers.map((c) => ({
      key: c.id,
      title: c.name || 'No name',
      sub: line(c.accountType === 'enterprise' ? 'B2B' : 'B2C', c.business?.legalName, c.phone, c.email),
      // Customers opens inside its list, so that list is opened with this person filled in.
      href: { pathname: '/customers', params: { q: c.phone || c.email || c.name } },
    })),
    more: !!p.nextCursor,
  };
};
const tasks = (state: 'open' | 'done'): Source => async (api, q) => {
  const p = await api.tasks.myTasks(null, { state, q });
  return {
    hits: p.tasks.map((t) => ({
      key: t.id,
      title: t.title,
      sub: line(t.code, t.statusLabel, t.dueOn && state === 'open' && `due ${formatDay(t.dueOn)}`),
      href: { pathname: '/tasks/[id]', params: { id: t.id } },
    })),
    more: !!p.nextCursor,
  };
};
const quotations: Source = async (api, q) => {
  const p = await api.work.quotations({ q });
  return {
    hits: p.quotations.map((x) => ({
      key: x.id,
      title: line(x.number, x.customer.name),
      sub: line(rupees(x.totalAmount), statusLabel(x.status), x.salesPerson),
      href: { pathname: '/quotations/[id]', params: { id: x.id } },
    })),
    more: !!p.nextCursor,
  };
};

type SearchAccess = Pick<Access, 'orderLists' | 'marketing' | 'websiteLeads' | 'metaLeads' | 'customers' | 'tasks' | 'quotations'>;

/** The groups this person may see, each with the lists it asks. Unknown switches count as on. */
export function searchGroups(access: SearchAccess, flags: Record<string, boolean> | undefined): SearchGroup[] {
  const on = (key: string) => flags?.[key] !== false;
  const paid = access.orderLists.includes('processing');
  const seller = access.orderLists.includes('mine');
  const leadsOn = on('leads');
  const all: SearchGroup[] = [
    {
      id: 'orders', title: 'Orders', icon: 'receipt-outline',
      // Paid first: for the GTM head an order in both lists opens as the work view.
      sources: [...(paid ? [paidOrders] : []), ...(seller ? [sellerOrders('mine'), sellerOrders('on_hold')] : []), ...(!paid && !seller && access.marketing ? [siteOrders] : [])],
    },
    {
      id: 'leads', title: 'Leads', icon: 'call-outline',
      sources: [...(leadsOn && access.websiteLeads ? [websiteLeads] : []), ...(leadsOn && access.metaLeads && on('meta-leads') ? [metaLeads] : [])],
    },
    { id: 'customers', title: 'Customers', icon: 'people-outline', sources: access.customers ? [customers] : [] },
    { id: 'tasks', title: 'My tasks', icon: 'checkbox-outline', sources: access.tasks && on('tasks') ? [tasks('open'), tasks('done')] : [] },
    { id: 'quotations', title: 'Quotations', icon: 'document-text-outline', sources: access.quotations ? [quotations] : [] },
  ];
  return all.filter((g) => g.sources.length);
}

/** Asks a group's lists together. Some failed → what the others found, `partial`; all failed → throws the first error. */
export async function runGroup(group: SearchGroup, api: SearchApis, q: string): Promise<Found & { partial: boolean }> {
  const settled = await Promise.allSettled(group.sources.map((s) => s(api, q)));
  const ok = settled.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
  if (!ok.length) throw (settled[0] as PromiseRejectedResult).reason;
  const seen = new Set<string>();
  const hits = ok.flatMap((f) => f.hits).filter((h) => !seen.has(h.key) && !!seen.add(h.key));
  return { hits, more: ok.some((f) => f.more), partial: ok.length < settled.length };
}

/** "Search orders, leads and tasks" */
export function searchPlaceholder(groups: SearchGroup[]): string {
  const names = groups.map((g) => (g.id === 'tasks' ? 'tasks' : g.title.toLowerCase()));
  const last = names.pop();
  return `Search ${names.length ? `${names.join(', ')} and ` : ''}${last ?? ''}`.trim();
}
