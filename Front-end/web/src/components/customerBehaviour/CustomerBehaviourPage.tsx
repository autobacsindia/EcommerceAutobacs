'use client';

import { Suspense, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Lightbulb, X } from 'lucide-react';
import apiClient from '@/lib/api';
import { formatDateTimeIST } from '@/lib/datetime';
import { useListParams } from '@/lib/hooks/useListParams';
import { ListClear, ListSelect } from '@/components/panel/ListControls';
import Customers from './Customers';
import DateChoice from './DateChoice';
import Funnel from './Funnel';
import HowWeCount from './HowWeCount';
import { Actions, Leaving, Routes } from './Leaving';
import { Card, Table, Tile } from './parts';
import ProductVisits from './ProductVisits';
import Visits from './Visits';
import type { Action, Area, GroupRow, HistoryDay, PageRow, ProblemRow, ProductRow, Reason, Report, TermRow } from './types';
import { ACTIONS, AREAS, dayName, DEVICES, istDayOf, istToday, num, problemName, REASONS, share, SOURCES, TYPES } from './words';
import './customerBehaviour.css';

const DayChart = dynamic(() => import('./DayChart'), { ssr: false, loading: () => <div className="h-[200px] rounded bg-gray-100" aria-hidden /> });

const options = (names: Record<string, string>) => Object.entries(names).map(([value, label]) => ({ value, label }));
const REASON_OPTIONS = Object.entries(REASONS).map(([value, r]) => ({ value, label: r.name }));
const TYPE_OPTIONS = Object.entries(TYPES).map(([value, t]) => ({ value, label: t.name }));

/**
 * "Customer behaviour": what visitors do on the website, where they stop, and what to try.
 * One page for the admin, marketing and Developer head panels; the API decides who may
 * open it, and that only the admin and the marketing head see named customers.
 */
export default function CustomerBehaviourPage() {
  return <Suspense><Tabs /></Suspense>;
}

const TABS = [{ key: '', name: 'Visitor behaviour' }, { key: 'products', name: 'Product visits' }];

/** The tab is in the address, so a link opens the same one. The dates stay when it changes. */
function Tabs() {
  const { values: { tab }, set } = useListParams({ tab: '' });
  const current = TABS.some((t) => t.key === tab) ? tab : '';
  return (
    <div className="cb-root space-y-4">
      <div role="tablist" aria-label="Customer behaviour" className="flex gap-1 border-b border-gray-200">
        {TABS.map((t) => (
          <button key={t.key} id={`cb-tab-${t.key}`} type="button" role="tab" aria-selected={current === t.key} aria-controls="cb-panel" onClick={() => set({ tab: t.key })}
            className={`-mb-px border-b-2 px-3 py-2.5 text-sm font-semibold ${current === t.key ? 'border-blue-600 text-blue-700' : 'border-transparent text-gray-600 hover:text-gray-900'}`}>
            {t.name}
          </button>
        ))}
      </div>
      <div id="cb-panel" role="tabpanel" aria-labelledby={`cb-tab-${current}`}>
        {current === 'products' ? <ProductVisits /> : <CustomerBehaviour />}
      </div>
    </div>
  );
}

function CustomerBehaviour() {
  const { values: v, set, clear } = useListParams({ from: '', to: '', device: '', source: '', type: '', area: '', reason: '', did: '', product: '', productName: '' });
  const today = istToday();
  const from = v.from || istToday(6);
  const to = v.to || today;
  const filters = { from, to, device: v.device, source: v.source, type: v.type, area: v.area, reason: v.reason, did: v.did, product: v.product };
  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value)).toString();
  const { data, error, isFetching, isPlaceholderData } = useQuery({
    queryKey: ['journey-report', query],
    queryFn: () => apiClient.get<{ data: Report }>(`/journey/report?${query}`).then((r) => r.data),
    placeholderData: (previous) => previous,
    staleTime: 60_000,
    retry: 1,
  });
  const filtered = Boolean(v.device || v.source || v.type || v.area || v.reason || v.did || v.product);

  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm text-gray-600">
        What visitors do on the website, where they stop, and what you could try. Staff and robots are not counted.
        A visit appears here about 30 minutes after it ends.
      </p>

      <div role="search" aria-label="Choose what to show" className="space-y-2 rounded-lg border border-gray-200 bg-gray-50 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <DateChoice from={from} to={to} onChange={set} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ListSelect label="Kind of visitor" value={v.type} onChange={(type) => set({ type })} options={TYPE_OPTIONS} allLabel="Every kind of visitor" />
          <ListSelect label="Left at" value={v.area} onChange={(area) => set({ area })} options={options(AREAS)} allLabel="Left anywhere" />
          <ListSelect label="Reason" value={v.reason} onChange={(reason) => set({ reason })} options={REASON_OPTIONS} allLabel="Any reason" />
          <ListSelect label="Did this" value={v.did} onChange={(did) => set({ did })} options={options(ACTIONS)} allLabel="Did anything" />
          <ListSelect label="Device" value={v.device} onChange={(device) => set({ device })} options={options(DEVICES)} allLabel="Every device" />
          <ListSelect label="Came from" value={v.source} onChange={(source) => set({ source })} options={options(SOURCES)} allLabel="Came from anywhere" />
          {v.product && (
            <button type="button" onClick={() => set({ product: '', productName: '' })}
              className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-blue-500 bg-blue-50 px-2.5 py-1.5 text-sm text-blue-800">
              <span className="truncate">Product: {v.productName || 'one product'}</span><X className="h-3.5 w-3.5 shrink-0" aria-label="Remove" />
            </button>
          )}
          {filtered && <ListClear onClear={() => clear(['from', 'to'])} />}
        </div>
      </div>

      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error instanceof Error ? error.message : 'Could not load the figures.'}</p>}
      {!data && isFetching && <p role="status" className="py-10 text-center text-sm text-gray-500">Working out the figures…</p>}
      {data && (
        <div className={`space-y-4 ${isPlaceholderData ? 'opacity-60' : ''}`} aria-busy={isPlaceholderData}>
          <Figures data={data} onProduct={(p) => set({ product: p.id, productName: p.name })}
            onLeaving={(area, reason) => set({ area, reason: reason ?? '' })} onAction={(did) => set({ did })} />
        </div>
      )}
      {data?.seesCustomers && <Visits query={query} />}
      {data?.seesCustomers && <Customers />}
      <AllDays />
      <HowWeCount />
    </div>
  );
}

function Figures({ data, onProduct, onLeaving, onAction }: {
  data: Report; onProduct: (p: ProductRow) => void; onLeaving: (area: Area, reason?: Reason) => void; onAction: (key: Action) => void;
}) {
  const { totals: t, orders } = data;
  if (!t.visits) {
    return (
      <p className="rounded-lg border border-dashed border-gray-300 p-8 text-center text-sm text-gray-600">
        No visits were recorded for these dates and choices.
        {orders.paid > 0 && ` The website did take ${num(orders.paid)} paid orders, so recording may have been switched off.`}
      </p>
    );
  }
  return (
    <>
      <Advice insights={data.insights} visitors={t.visitors} />

      <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5" aria-label="Overview">
        <Tile label="Visits" value={num(t.visits)} />
        <Tile label="Visitors" value={num(t.visitors)} note={`${num(t.remembered)} agreed to be remembered`} />
        <Tile label="Returning visitors" value={num(t.returning)} note={`of the ${num(t.remembered)} who agreed`} />
        <Tile label="Product views" value={num(t.productViews)} />
        <Tile label="Visits with a cart" value={num(t.withCart)} />
        <Tile label="Checkouts started" value={num(t.checkouts)} />
        <Tile label="Left with a cart" value={num(t.abandonedCarts)} note="people, not paid" />
        <Tile label="Paid website orders" value={num(orders.paid)} note={`from the order book; ${num(t.paid)} matched to a visit`} />
        <Tile label="Visitors who bought" value={share(t.conversionPct)} note={`${num(t.converted)} of ${num(t.visitors)}`} />
        <Tile label="Searches" value={num(t.searches)} />
      </dl>

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title="From visit to order" hint="People who got at least this far. Someone already logged in is not counted as leaving at login.">
          <Funnel stages={data.funnel} worst={data.worst} />
          {t.leftForSocialLogin > 0 && (
            <p className="mt-3 text-[13px] text-gray-600">
              {num(t.leftForSocialLogin)} people went to Google or Facebook to log in and did not agree to be remembered. We cannot tell
              if they came back, so they are left out of these steps.
            </p>
          )}
        </Card>
        <div className="min-w-0 space-y-4">
          <Card title="Visitors each day"><DayChart rows={data.days} x="day" field="people" name="Visitors" color="var(--cb-main)" kind="line" /></Card>
          <Card title="Carts each day" hint="People who added something to the cart."><DayChart rows={data.days} x="day" field="carts" name="Added to cart" color="var(--cb-second)" kind="bar" /></Card>
        </div>
      </div>

      <Leaving rows={data.leaving ?? []} onPick={onLeaving} />

      <div className="grid gap-4 xl:grid-cols-2">
        <Routes rows={data.routes ?? []} />
        <Actions rows={data.actions ?? []} visits={t.visits} onPick={onAction} />
      </div>

      <Card title="Kinds of visitor" hint="Each person is counted once, at the furthest they got.">
        <Table rows={data.types.filter((x) => x.people > 0).sort((a, b) => b.people - a.people)} rowKey={(x) => x.key} columns={[
          { head: 'Kind', cell: (x) => <><span className="font-medium text-gray-900">{TYPES[x.key].name}</span><span className="block text-[13px] text-gray-600">{TYPES[x.key].means}</span></> },
          { head: 'People', right: true, cell: (x) => num(x.people) },
          { head: 'Share', right: true, cell: (x) => share(Math.round((x.people / t.visitors) * 1000) / 10) },
        ]} />
      </Card>

      <Problems rows={data.problems} />

      <div className="grid gap-4 xl:grid-cols-2">
        <Products title="Most viewed products" rows={data.products} onProduct={onProduct} />
        <Products title="Often added to cart but not bought" rows={data.unbought} onProduct={onProduct} />
        <Terms title="Popular searches" rows={data.searches} />
        <Terms title="Searches that found nothing" rows={data.emptySearches} empty="Every search showed at least one product." />
        <Pages title="Most visited pages" rows={data.topPages} />
        <Pages title="Pages where most visits end" hint="Pages opened in at least 30 visits." rows={data.exitPages} empty="No page had 30 visits yet." />
        <Groups title="Devices" names={DEVICES} rows={data.devices} />
        <Groups title="Where visitors came from" names={SOURCES} rows={data.sources} />
      </div>
      <p className="text-xs text-gray-500">Figures from {formatDateTimeIST(data.asOf)}. They are refreshed every 5 minutes.</p>
    </>
  );
}

function Advice({ insights, visitors }: { insights: Report['insights']; visitors: number }) {
  if (!insights) {
    return <p className="text-sm text-gray-600">Suggestions are worked out for all visitors. Remove the other filters to see them (device and source can stay).</p>;
  }
  return (
    <Card title="What to look at first" hint="A problem is something the website recorded. A pattern only shows where people leave: the reason is not known, so treat the advice as something to try.">
      {!insights.items.length && (
        <p className="text-sm text-gray-600">
          {insights.enough ? 'Nothing stands out for these dates.' : `Not enough visitors yet: ${num(visitors)} so far, and at least ${insights.needed} are needed. Choose more days.`}
        </p>
      )}
      <ul className="grid gap-3 lg:grid-cols-2">
        {insights.items.map((i) => (
          <li key={i.key} className="rounded-lg border border-gray-200 p-3.5">
            <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium ${i.kind === 'fault' ? 'bg-red-100 text-red-800' : 'bg-gray-100 text-gray-800'}`}>
              {i.kind === 'fault' ? <AlertTriangle className="h-3 w-3" aria-hidden /> : <Lightbulb className="h-3 w-3" aria-hidden />}
              {i.kind === 'fault' ? 'Problem' : 'Pattern'}
            </span>
            <h3 className="mt-1.5 font-semibold text-gray-900">{i.title}</h3>
            <p className="mt-1 text-sm text-gray-700">{i.detail}</p>
            <p className="mt-1.5 text-sm text-gray-900"><strong className="font-semibold">Try this:</strong> {i.advice}</p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function Problems({ rows }: { rows: ProblemRow[] }) {
  return (
    <Card title="Problems people ran into" hint="“Our side” is a fault on the website or its server. “Refused” means the website or the bank said no for a reason.">
      <Table rows={rows} rowKey={(r) => `${r.kind}${r.code}${r.technical}`} empty="No login, checkout or payment problems were recorded." columns={[
        { head: 'What happened', cell: (r) => problemName(r.kind, r.code) },
        { head: 'Type', cell: (r) => <span className={`whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-medium ${r.technical ? 'bg-red-100 text-red-800' : 'bg-gray-100 text-gray-800'}`}>{r.technical ? 'Our side' : 'Refused'}</span> },
        { head: 'People', right: true, cell: (r) => num(r.people) },
        { head: 'Last seen', right: true, cell: (r) => dayName(istDayOf(r.last)) },
      ]} />
    </Card>
  );
}

function Products({ title, rows, onProduct }: { title: string; rows: ProductRow[]; onProduct: (p: ProductRow) => void }) {
  return (
    <Card title={title} hint="Choose a product to see only the visits that included it. Numbers are visits.">
      <Table rows={rows} rowKey={(r) => r.id} columns={[
        { head: 'Product', cell: (r) => <button type="button" onClick={() => onProduct(r)} className="text-left text-blue-700 hover:underline">{r.name}</button> },
        { head: 'Viewed', right: true, cell: (r) => num(r.viewed) },
        { head: 'In cart', right: true, cell: (r) => num(r.carted) },
        { head: 'Not bought', right: true, cell: (r) => num(r.notBought) },
      ]} />
    </Card>
  );
}

const Terms = ({ title, rows, empty }: { title: string; rows: TermRow[]; empty?: string }) => (
  <Card title={title}>
    <Table rows={rows} rowKey={(r) => r.term} empty={empty} columns={[
      { head: 'Search', cell: (r) => r.term },
      { head: 'Visits', right: true, cell: (r) => num(r.visits) },
      { head: 'Found nothing', right: true, cell: (r) => num(r.empty) },
      { head: 'Opened no product', right: true, cell: (r) => num(r.noProduct) },
    ]} />
  </Card>
);

const Pages = ({ title, hint, rows, empty }: { title: string; hint?: ReactNode; rows: PageRow[]; empty?: string }) => (
  <Card title={title} hint={hint}>
    <Table rows={rows} rowKey={(r) => r.page} empty={empty} columns={[
      { head: 'Page', cell: (r) => <span className="[overflow-wrap:anywhere]">{r.page === '/' ? 'Home page' : r.page}</span> },
      { head: 'Visits', right: true, cell: (r) => num(r.visits) },
      { head: 'Started here', right: true, cell: (r) => num(r.landings) },
      { head: 'Ended here', right: true, cell: (r) => `${num(r.exits)} (${share(r.exitPct)})` },
    ]} />
  </Card>
);

const Groups = ({ title, names, rows }: { title: string; names: Record<string, string>; rows: GroupRow[] }) => (
  <Card title={title}>
    <Table rows={rows} rowKey={(r) => r.key} columns={[
      { head: title === 'Devices' ? 'Device' : 'From', cell: (r) => names[r.key] ?? r.key },
      { head: 'Visitors', right: true, cell: (r) => num(r.people) },
      { head: 'Added to cart', right: true, cell: (r) => num(r.carts) },
      { head: 'Bought', right: true, cell: (r) => num(r.paid) },
    ]} />
  </Card>
);

/** The saved daily totals: they stay after the visits themselves are deleted. */
function AllDays() {
  const [open, setOpen] = useState(false);
  const { data, error, isLoading } = useQuery({
    queryKey: ['journey-history'],
    queryFn: () => apiClient.get<{ data: { days: HistoryDay[] } }>(`/journey/history?from=${istToday(365)}&to=${istToday()}`).then((r) => [...r.data.days].reverse()),
    enabled: open,
    staleTime: 5 * 60_000,
  });
  return (
    <details className="rounded-lg border border-gray-200 bg-white p-4 sm:p-5" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer text-base font-semibold text-gray-900">Every day of the last year</summary>
      <p className="mt-1 text-[13px] text-gray-600">Totals saved each night. They hold no personal details and are kept for good.</p>
      <div className="mt-3 max-h-96 overflow-y-auto">
        {isLoading && <p role="status" className="text-sm text-gray-500">Loading…</p>}
        {error && <p role="alert" className="text-sm text-red-700">Could not load the daily totals.</p>}
        {data && <Table rows={data} rowKey={(r) => r.day} empty="The first totals are saved the night after recording starts." columns={[
          { head: 'Day', cell: (r) => `${dayName(r.day)} ${r.day.slice(0, 4)}` },
          { head: 'Visits', right: true, cell: (r) => num(r.visits) },
          { head: 'Visitors', right: true, cell: (r) => num(r.people) },
          { head: 'With a cart', right: true, cell: (r) => num(r.carts) },
          { head: 'Checkouts', right: true, cell: (r) => num(r.checkouts) },
          { head: 'Paid orders', right: true, cell: (r) => num(r.orders) },
        ]} />}
      </div>
    </details>
  );
}
