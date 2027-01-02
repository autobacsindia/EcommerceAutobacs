'use client';

import { useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import apiClient from '@/lib/api';
import { formatDateTimeIST } from '@/lib/datetime';
import { useListParams } from '@/lib/hooks/useListParams';
import { ListClear, ListSelect } from '@/components/panel/ListControls';
import SearchSelect from '@/components/ui/SearchSelect';
import DateChoice from './DateChoice';
import { Card, Table, Tile } from './parts';
import type { ProductVisitRow, ProductVisitsReport, Unit } from './types';
import { dayName, DEVICES, istToday, num, share } from './words';

const DayChart = dynamic(() => import('./DayChart'), { ssr: false, loading: () => <div className="h-[200px] rounded bg-gray-100" aria-hidden /> });

const UNITS: { key: Unit; name: string; each: string }[] = [
  { key: 'day', name: 'Daily', each: 'day' }, { key: 'week', name: 'Weekly', each: 'week' }, { key: 'month', name: 'Monthly', each: 'month' },
];
const MONTH = new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const LABELS: Record<Unit, (day: string) => string> = {
  day: dayName, week: (d) => `Week of ${dayName(d)}`, month: (d) => MONTH.format(new Date(`${d}T00:00:00Z`)),
};
const SORTS = {
  views: { name: 'Most views', by: (p: ProductVisitRow) => p.views },
  visitors: { name: 'Most unique visitors', by: (p: ProductVisitRow) => p.visitors },
  carted: { name: 'Most added to cart', by: (p: ProductVisitRow) => p.carted },
  orders: { name: 'Most paid orders', by: (p: ProductVisitRow) => soldOf(p) },
};
type Sort = keyof typeof SORTS;
const SHOWN = 20;
/** Below this a change is a few people, not a trend. */
const MIN_BEFORE = 10;
const MIN_VISITORS = 30;
const soldOf = (p: ProductVisitRow) => p.orders.web + p.orders.team;
const changeOf = (now: number, before: number | null) => (before === null || before < MIN_BEFORE ? null : Math.round(((now - before) / before) * 100));

/** Which products people look at most, and which of those do not sell. Same visits and same rules as the other tab. */
export default function ProductVisits() {
  const { values: v, set, clear } = useListParams({ from: '', to: '', category: '', device: '', by: '' });
  const from = v.from || istToday(6);
  const to = v.to || istToday();
  const query = new URLSearchParams(Object.entries({ from, to, category: v.category, device: v.device, by: v.by }).filter(([, value]) => value)).toString();
  const { data, error, isFetching, isPlaceholderData } = useQuery({
    queryKey: ['journey-products', query],
    queryFn: () => apiClient.get<{ data: ProductVisitsReport }>(`/journey/products?${query}`).then((r) => r.data),
    placeholderData: (previous) => previous,
    staleTime: 60_000,
    retry: 1,
  });
  const category = data?.categoryOptions.find((c) => c.id === v.category)?.name;

  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm text-gray-600">
        Which products visitors open, how often, and which of them sell. Staff and known robots are not counted.
        A visit appears here about 30 minutes after it ends.
      </p>
      <div role="search" aria-label="Choose what to show" className="space-y-2 rounded-lg border border-gray-200 bg-gray-50 p-3">
        <div className="flex flex-wrap items-center gap-2"><DateChoice from={from} to={to} onChange={set} /></div>
        <div className="flex flex-wrap items-center gap-2">
          <SearchSelect id="pv-category" ariaLabel="Product category" value={v.category} valueLabel={category} placeholder="Every product category" className="w-full sm:w-80"
            choices={(data?.categoryOptions ?? []).map((c) => ({ value: c.id, label: c.name }))} onPick={(c) => set({ category: c.value })} />
          {v.category && (
            <button type="button" onClick={() => set({ category: '' })} className="inline-flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-gray-700 hover:bg-gray-50">
              <X className="h-3.5 w-3.5" aria-hidden /> Every category
            </button>
          )}
          <ListSelect label="Device" value={v.device} onChange={(device) => set({ device })} options={Object.entries(DEVICES).map(([value, label]) => ({ value, label }))} allLabel="Every device" />
          {(v.category || v.device) && <ListClear onClear={() => clear(['from', 'to', 'by'])} />}
        </div>
      </div>

      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error instanceof Error ? error.message : 'Could not load the figures.'}</p>}
      {!data && isFetching && <p role="status" className="py-10 text-center text-sm text-gray-500">Working out the figures…</p>}
      {data && (
        <div className={`space-y-4 ${isPlaceholderData ? 'opacity-60' : ''}`} aria-busy={isPlaceholderData}>
          <Figures data={data} unit={(UNITS.some((u) => u.key === v.by) ? v.by : 'day') as Unit} inside={category} onUnit={(by) => set({ by: by === 'day' ? '' : by })} onCategory={(id) => set({ category: id })} />
        </div>
      )}
    </div>
  );
}

function Figures({ data, unit, inside, onUnit, onCategory }: {
  data: ProductVisitsReport; unit: Unit; inside?: string; onUnit: (by: Unit) => void; onCategory: (id: string) => void;
}) {
  const { totals: t } = data;
  // While the next grouping loads, the chart still shows the last one: label it as what it is.
  const by = UNITS.find((u) => u.key === data.filter.by) ?? UNITS[0];
  if (!t.views) return <p className="rounded-lg border border-dashed border-gray-300 p-8 text-center text-sm text-gray-600">No product was opened for these dates and choices.</p>;
  return (
    <>
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5" aria-label="Overview">
        <Tile label="Product views" value={num(t.views)} note={beforeNote(t.views, t.viewsBefore, data)} />
        <Tile label="Unique visitors" value={num(t.visitors)} note="opened at least one product" />
        <Tile label="Products viewed" value={num(t.products)} note={`${num(t.carted)} were added to a cart`} />
        <Tile label="Viewed and sold" value={num(t.sold)} note="products with a paid order" />
        <Tile label="Viewed, not sold" value={num(t.unsold)} note={`products with ${data.unsoldMin} or more visitors`} />
      </dl>

      <Highlights data={data} />

      <Card title="Views over time" hint={`Each bar is one ${by.each}.${by.key === 'day' ? '' : ` The first and last ${by.each} can be part of a ${by.each}, because only the dates you chose are counted.`}`}>
        <div role="group" aria-label="Group by" className="mb-3 flex gap-1.5">
          {UNITS.map((u) => (
            <button key={u.key} type="button" aria-pressed={unit === u.key} onClick={() => onUnit(u.key)}
              className={`rounded-full px-3 py-1.5 text-sm font-medium ${unit === u.key ? 'bg-gray-900 text-white' : 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`}>{u.name}</button>
          ))}
        </div>
        <div className="grid gap-6 xl:grid-cols-2">
          <figure className="min-w-0"><figcaption className="mb-1 text-sm font-medium text-gray-800">Product views</figcaption>
            <DayChart rows={data.chart} x="start" field="views" name="Product views" color="var(--cb-main)" kind="bar" label={LABELS[by.key]} /></figure>
          <figure className="min-w-0"><figcaption className="mb-1 text-sm font-medium text-gray-800">Unique visitors</figcaption>
            <DayChart rows={data.chart} x="start" field="visitors" name="Unique visitors" color="var(--cb-second)" kind="bar" label={LABELS[by.key]} /></figure>
        </div>
        <details className="mt-3">
          <summary className="cursor-pointer text-sm text-blue-700">See the numbers</summary>
          <div className="mt-2 max-h-72 overflow-y-auto">
            <Table rows={[...data.chart].reverse()} rowKey={(r) => r.start} columns={[
              { head: by.name, cell: (r) => LABELS[by.key](r.start) },
              { head: 'Views', right: true, cell: (r) => num(r.views) },
              { head: 'Unique visitors', right: true, cell: (r) => num(r.visitors) },
            ]} />
          </div>
        </details>
      </Card>

      <Ranking rows={data.products} all={t.products} compared={!!data.before} />

      <div className="grid gap-4 xl:grid-cols-2">
        <Card title={inside ? `Inside ${inside}` : 'Most viewed categories'} hint="Choose one to see only its products. A product in two categories counts in both.">
          <Table rows={data.categories} rowKey={(c) => c.id} empty="There are no smaller categories inside this one." columns={[
            { head: 'Category', cell: (c) => (
              <div className="min-w-[9rem]">
                <button type="button" onClick={() => onCategory(c.id)} className="text-left text-blue-700 hover:underline">{c.name}</button>
                <Bar part={c.views} most={data.categories[0].views} />
              </div>
            ) },
            { head: 'Views', right: true, cell: (c) => num(c.views) },
            { head: 'Products', right: true, cell: (c) => num(c.products) },
            { head: 'Sold', right: true, cell: (c) => num(c.soldProducts) },
          ]} />
        </Card>
        <Card title="Viewed but not sold" hint={`At least ${data.unsoldMin} visitors and no paid order in these dates, on the website or through our team. Most viewed first.`}>
          <Table rows={data.unsold.slice(0, 15)} rowKey={(p) => p.id} empty="None for these dates." columns={[
            { head: 'Product', cell: (p) => <Product p={p} /> },
            { head: 'Visitors', right: true, cell: (p) => num(p.visitors) },
            { head: 'Added to cart', right: true, cell: (p) => num(p.carted) },
          ]} />
        </Card>
      </div>

      <details className="rounded-lg border border-gray-200 bg-white p-4 sm:p-5">
        <summary className="cursor-pointer text-base font-semibold text-gray-900">How we count</summary>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-gray-700">
          <li><strong>Views:</strong> every time a product page is opened. One person can add several. Until 2 January 2027, somebody who opened several products counted once for each.</li>
          <li><strong>Unique visitors:</strong> someone who accepted cookies is one person however often they come. Others count again on each visit, so the real number is a little lower.</li>
          <li><strong>Paid orders:</strong> from our order book, so they are not limited to the device you choose. “Team” is an order our staff entered. A buyer may have opened the product on an earlier day.</li>
          <li><strong>Robots:</strong> known ones are left out. Some pretend to be people, mostly on computers: choose Phone under Device to see the figures without those.</li>
          <li><strong>Dates:</strong> details are kept for 90 days, and recording began on 1 January 2027.</li>
        </ul>
      </details>
      <p className="text-xs text-gray-500">Figures from {formatDateTimeIST(data.asOf)}. They are refreshed every 5 minutes.</p>
    </>
  );
}

function beforeNote(now: number, before: number | null, { before: dates }: ProductVisitsReport) {
  const change = changeOf(now, before);
  if (change === null || !dates) return undefined;
  const than = `than ${dayName(dates.from)} to ${dayName(dates.to)}`;
  return change === 0 ? 'same as the days before' : `${Math.abs(change)}% ${change > 0 ? 'more' : 'fewer'} ${than}`;
}

/** What to do with the numbers: only said when enough people looked. */
function Highlights({ data }: { data: ProductVisitsReport }) {
  const enough = data.products.filter((p) => p.visitors >= MIN_VISITORS);
  const best = [...enough].filter((p) => p.carted >= 3).sort((a, b) => (b.cartPct ?? 0) - (a.cartPct ?? 0))[0];
  const unsold = data.unsold.find((p) => p.visitors >= MIN_VISITORS);
  const rising = enough.filter((p) => (changeOf(p.views, p.viewsBefore) ?? 0) >= 25).sort((a, b) => changeOf(b.views, b.viewsBefore)! - changeOf(a.views, a.viewsBefore)!)[0];
  const items: { label: string; p: ProductVisitRow; fact: string; idea: string }[] = [];
  if (best) items.push({ label: 'Wanted most', p: best, fact: `${share(best.cartPct)} of ${num(best.visitors)} visitors added it to the cart.`, idea: 'A good choice for an ad or the home page.' });
  if (unsold) items.push({ label: 'Looked at, not sold', p: unsold, fact: `${num(unsold.visitors)} visitors, ${num(unsold.carted)} added it to the cart, no paid order.`, idea: 'Check its price, delivery charge, photos and which cars it fits.' });
  if (rising) items.push({ label: 'Rising', p: rising, fact: `${changeOf(rising.views, rising.viewsBefore)}% more views than the days before.`, idea: 'Make sure we can supply it, and consider posting about it.' });
  if (!items.length) return <p className="text-sm text-gray-600">Suggestions appear once a product has at least {MIN_VISITORS} visitors. Choose more days to see them sooner.</p>;
  return (
    <ul className="grid gap-3 lg:grid-cols-3" aria-label="What stands out">
      {items.map(({ label, p, fact, idea }) => (
        <li key={label} className="min-w-0 rounded-lg border border-gray-200 bg-white p-4">
          <p className="text-[13px] font-medium text-gray-600">{label}</p>
          <div className="mt-2"><Product p={p} /></div>
          <p className="mt-2 text-sm text-gray-700">{fact}</p>
          <p className="mt-1 text-sm text-gray-900"><strong className="font-semibold">Try this:</strong> {idea}</p>
        </li>
      ))}
    </ul>
  );
}

const Bar = ({ part, most }: { part: number; most: number }) => (
  <div className="mt-1.5 h-2 rounded bg-gray-100" aria-hidden><div className="h-full rounded bg-[var(--cb-main)]" style={{ width: `${Math.max((part / Math.max(most, 1)) * 100, 1)}%` }} /></div>
);

function Product({ p, children }: { p: ProductVisitRow; children?: ReactNode }) {
  return (
    <div className="flex min-w-[12rem] items-start gap-2.5">
      <div className="h-11 w-11 shrink-0 overflow-hidden rounded border border-gray-200 bg-gray-50">
        {p.image && <Image src={p.image} alt="" width={44} height={44} sizes="44px" className="h-full w-full object-cover" />}
      </div>
      <div className="min-w-0 flex-1">
        {p.slug ? <a href={`/products/${p.slug}`} target="_blank" rel="noopener noreferrer" className="text-blue-700 hover:underline">{p.name}</a> : <span>{p.name}</span>}
        <span className="block text-[13px] text-gray-600">
          {p.price !== null && `₹${num(p.price)}`}
          {p.stock === 'out' && <span className="ml-1.5 rounded bg-red-100 px-1.5 py-0.5 text-xs font-medium text-red-800">Out of stock</span>}
        </span>
        {children}
      </div>
    </div>
  );
}

function Change({ p }: { p: ProductVisitRow }) {
  const change = changeOf(p.views, p.viewsBefore);
  if (change === null) return <span className="text-gray-500">–</span>;
  const Arrow = change < 0 ? ArrowDown : ArrowUp;
  return <span className="inline-flex items-center gap-0.5">{change !== 0 && <Arrow className="h-3.5 w-3.5" aria-label={change > 0 ? 'up' : 'down'} />}{Math.abs(change)}%</span>;
}

function Ranking({ rows, all, compared }: { rows: ProductVisitRow[]; all: number; compared: boolean }) {
  const [sort, setSort] = useState<Sort>('views');
  const [open, setOpen] = useState(false);
  const value = SORTS[sort].by;
  const sorted = [...rows].sort((a, b) => value(b) - value(a) || a.rank - b.rank);
  const most = value(sorted[0]);
  const shown = (open ? sorted : sorted.slice(0, SHOWN)).map((p, i) => ({ p, place: i + 1 }));
  return (
    <Card title="Product ranking" hint={all > rows.length ? `The ${num(rows.length)} most viewed of ${num(all)} products.` : 'Every product that was opened.'}>
      <ListSelect label="Rank by" value={sort} onChange={(s) => setSort(s as Sort)} options={Object.entries(SORTS).map(([key, s]) => ({ value: key, label: s.name }))} />
      <div className="mt-3">
        <Table rows={shown} rowKey={({ p }) => p.id} columns={[
          { head: 'No.', cell: ({ place }) => <span className="font-semibold tabular-nums text-gray-900">{place}</span> },
          { head: 'Product', cell: ({ p }) => <Product p={p}><Bar part={value(p)} most={most} /></Product> },
          { head: 'Views', right: true, cell: ({ p }) => num(p.views) },
          { head: 'Unique visitors', right: true, cell: ({ p }) => num(p.visitors) },
          { head: 'Added to cart', right: true, cell: ({ p }) => `${num(p.carted)} (${share(p.cartPct)})` },
          { head: 'Paid orders', right: true, cell: ({ p }) => <>{num(soldOf(p))}{p.orders.team > 0 && <span className="block text-xs text-gray-500">{num(p.orders.team)} by team</span>}</> },
          ...(compared ? [{ head: 'Change in views', right: true, cell: ({ p }: { p: ProductVisitRow }) => <Change p={p} /> }] : []),
        ]} />
      </div>
      {rows.length > SHOWN && (
        <button type="button" onClick={() => setOpen(!open)} className="mt-3 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50">
          {open ? `Show the first ${SHOWN}` : `Show all ${num(rows.length)}`}
        </button>
      )}
    </Card>
  );
}
