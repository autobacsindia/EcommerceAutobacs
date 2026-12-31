'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowRight, ChevronDown, Info, Trophy } from 'lucide-react';
import { useDebounced } from '@/components/procurement/CatalogSuggestions';
import { usePointsCalculator } from '@/hooks/queries/useIncentives';
import { levelProgress, monthLabel, points, rupees, wholeRupees, type PointsEstimate, type SalesNeeded, type Standing } from '@/lib/incentives';
import {
  EMPTY_FORM, amountProblem, calculatorQuery, discountProblem, discountSteps, inStep, quantityProblem, type CalculatorForm,
} from '@/lib/pointsCalculator';
import LevelBadge from './LevelBadge';

/**
 * Points calculator (owner, 2026-12-31): type a sale, see its points, the working and
 * what is left to every level. An estimate: nothing here is saved. Every figure comes
 * from the server, which runs the same rules as the real points.
 */
const QUICK_AMOUNTS = [50000, 100000, 250000, 500000];
const pts2 = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
const rate = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 4 })}`;
const percent = (share: number) => `${Math.round(share * 10000) / 100}%`;
const errorText = (e: unknown) =>
  (e as { rawData?: { message?: string } })?.rawData?.message || 'Could not work out the points. Please try again.';

const CARD = 'rounded-xl border border-gray-200 bg-white p-4 sm:p-5';
const FIELD = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-gray-900 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500';
const chip = (on: boolean) => `min-h-10 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${on ? 'border-blue-600 bg-blue-50 text-blue-800' : 'border-gray-300 text-gray-700 hover:bg-gray-50'}`;

export default function PointsCalculator() {
  const [form, setForm] = useState<CalculatorForm>(EMPTY_FORM);
  const set = (patch: Partial<CalculatorForm>) => setForm((f) => ({ ...f, ...patch }));
  const settled = useDebounced(form, 300);
  const [max, setMax] = useState<number>();
  const { data, error, isPlaceholderData } = usePointsCalculator(calculatorQuery(settled, max));
  if (data && data.options.maxAmount !== max) setMax(data.options.maxAmount);

  const problem = amountProblem(form.amount, max);
  const blocked = problem || discountProblem(form.discount) || quantityProblem(form);
  const working = isPlaceholderData || settled !== form;
  const showResult = !!data?.calculation && !!data.after && !blocked && !!form.amount.trim();

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Points calculator</h1>
          <p className="text-sm text-gray-600">See what a sale would earn you. This is an estimate: nothing you type here changes your points or any sale.</p>
        </div>
        <Link href="/team/roav-points" className="inline-flex items-center gap-1 text-sm font-medium text-blue-700 hover:underline">My Roav Points<ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
      </div>

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <SaleForm form={form} set={set} data={data} problem={problem} />
        <div aria-live="polite" aria-busy={working} className={`transition-opacity ${working && data ? 'opacity-60' : ''}`}>
          {error && !blocked ? (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">{errorText(error)}</p>
          ) : showResult ? <Result data={data} /> : <EmptyResult />}
        </div>
      </div>

      {data ? (
        <div className={`space-y-5 transition-opacity ${working ? 'opacity-60' : ''}`}>
          <NextLevel data={data} withSale={showResult} />
          <Levels data={data} withSale={showResult} />
          <MonthEndNotes data={data} />
        </div>
      ) : !error && <div aria-label="Loading your level" className="h-40 animate-pulse rounded-xl bg-gray-100" />}
    </div>
  );
}

function SaleForm({ form, set, data, problem }: { form: CalculatorForm; set: (p: Partial<CalculatorForm>) => void; data?: PointsEstimate; problem: string | null }) {
  const [more, setMore] = useState(false);
  const o = data?.options;
  const discountError = discountProblem(form.discount);
  const quantityError = quantityProblem(form);
  const b2bMatters = !!o && (o.b2bDealerDiscountPercent > 0 || o.priority.some((p) => p.b2b !== p.b2c));
  const chosen = [
    Number(form.discount) > 0 ? `${form.discount}% discount` : null,
    form.special ? 'urgent or sub-dealer' : null,
    form.b2b ? 'B2B' : null,
    form.priority ? 'priority product' : null,
  ].filter(Boolean).join(', ');

  return (
    <section className={`${CARD} space-y-4`} aria-label="The sale">
      <div>
        <label htmlFor="sale-amount" className="text-sm font-semibold text-gray-900">Sales amount for one order</label>
        <div className="relative mt-1.5">
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-4 flex items-center text-2xl font-semibold text-gray-500">₹</span>
          <input
            id="sale-amount" inputMode="decimal" autoComplete="off" placeholder="50,000" value={form.amount} maxLength={24}
            onChange={(e) => set({ amount: e.target.value })} aria-invalid={!!problem} aria-describedby="sale-amount-hint"
            className={`${FIELD} py-3 pl-11 text-2xl font-bold tabular-nums`}
          />
        </div>
        <p id="sale-amount-hint" role={problem ? 'alert' : undefined} className={`mt-1.5 text-sm ${problem ? 'text-red-700' : 'text-gray-600'}`}>
          {problem || 'What the customer pays for the products, after any discount. Leave out delivery charges.'}
        </p>
        <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Quick amounts">
          {QUICK_AMOUNTS.map((n) => <button key={n} type="button" onClick={() => set({ amount: n.toLocaleString('en-IN') })} className={chip(false)}>{wholeRupees(n)}</button>)}
        </div>
      </div>

      <fieldset>
        <legend className="text-sm font-semibold text-gray-900">This amount is</legend>
        <div className="mt-1.5 grid grid-cols-2 gap-2">
          {([['included', 'With GST'], ['excluded', 'Before GST']] as const).map(([value, label]) => (
            <button key={value} type="button" aria-pressed={form.gst === value} onClick={() => set({ gst: value })} className={chip(form.gst === value)}>{label}</button>
          ))}
        </div>
      </fieldset>

      {o && (
        <div className="border-t border-gray-200 pt-3">
          <button type="button" aria-expanded={more} aria-controls="sale-more" onClick={() => setMore(!more)} className="flex min-h-10 w-full items-center justify-between gap-2 text-left text-sm font-semibold text-gray-900">
            <span>Discount and other details <span className="font-normal text-gray-600">{chosen ? `(${chosen})` : '(optional)'}</span></span>
            <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${more ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          {more && (
            <div id="sale-more" className="mt-2 space-y-4">
              <div>
                <label htmlFor="sale-discount" className="text-sm font-medium text-gray-800">Discount you gave, % off the {form.b2b && o.b2bDealerDiscountPercent > 0 ? 'dealer' : 'website'} price</label>
                <div className="mt-1.5 flex flex-wrap gap-2" role="group" aria-label="Discount steps">
                  {discountSteps(o.discountKeep).map((s, i) => (
                    <button key={s.label} type="button" aria-pressed={inStep(form.discount, o.discountKeep, i)} onClick={() => set({ discount: s.percent })} className={chip(inStep(form.discount, o.discountKeep, i))}>
                      {s.label}<span className="block text-xs font-normal">keeps {percent(s.keep)}</span>
                    </button>
                  ))}
                </div>
                <input id="sale-discount" inputMode="decimal" autoComplete="off" placeholder="0" value={form.discount} maxLength={6} aria-invalid={!!discountError} onChange={(e) => set({ discount: e.target.value })} className={`${FIELD} mt-2 max-w-32`} />
                {discountError && <p role="alert" className="mt-1 text-sm text-red-700">{discountError}</p>}
              </div>
              {o.specialSourcingKeep !== 1 && (
                <Check checked={form.special} onChange={(special) => set({ special })}>Sent urgently by air, or bought from a sub-dealer (keeps {percent(o.specialSourcingKeep)} of the points)</Check>
              )}
              {b2bMatters && <Check checked={form.b2b} onChange={(b2b) => set({ b2b })}>Business (B2B) customer</Check>}
              {o.priority.length > 0 && (
                <div className="flex flex-wrap gap-3">
                  <label className="min-w-0 flex-1 text-sm font-medium text-gray-800">Priority product
                    <select value={form.priority} onChange={(e) => set({ priority: e.target.value })} className={`${FIELD} mt-1`}>
                      <option value="">None</option>
                      {o.priority.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
                    </select>
                  </label>
                  {form.priority && (
                    <label className="w-24 text-sm font-medium text-gray-800">Units
                      <input inputMode="numeric" value={form.quantity} maxLength={4} onChange={(e) => set({ quantity: e.target.value })} aria-invalid={!!quantityError} className={`${FIELD} mt-1`} />
                    </label>
                  )}
                  {quantityError && <p role="alert" className="basis-full text-sm text-red-700">{quantityError}</p>}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="flex min-h-10 items-start gap-2.5 text-sm text-gray-800">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-blue-600" />
      <span>{children}</span>
    </label>
  );
}

function EmptyResult() {
  return (
    <div className="flex min-h-56 flex-col items-center justify-center rounded-xl border border-dashed border-gray-300 p-6 text-center">
      <Trophy className="h-8 w-8 text-amber-600" aria-hidden="true" />
      <p className="mt-2 font-semibold text-gray-900">Type an amount to see the points</p>
      <p className="mt-1 text-sm text-gray-600">Try as many as you like.</p>
    </div>
  );
}

const Level = ({ slab }: { slab: string | null }) => (slab ? <LevelBadge level={slab} /> : <span className="text-sm text-gray-700">No level yet</span>);

/** The answer and, under it, every step the rules took. */
function Result({ data }: { data: PointsEstimate }) {
  const c = data.calculation!;
  const after = data.after!;
  const { current, options } = data;
  const single = c.portions.length === 1;
  return (
    <section className={CARD} aria-label="Points for this sale">
      <p className="text-sm font-medium text-gray-600">This sale would earn</p>
      <p className="mt-0.5 text-4xl font-bold tabular-nums text-blue-700">{points(c.total)} <span className="text-xl">points</span></p>

      <dl className="mt-4 divide-y divide-gray-100 text-sm">
        <Line label={`Amount entered (${c.includesGst ? 'with' : 'before'} GST)`} value={rupees(c.amount)} />
        <Line label={c.includesGst ? 'Value before GST' : 'With GST the customer pays'} note={c.includesGst ? `GST of ${percent(options.gstRate)} taken out: ${rupees(c.gst)}` : undefined} value={rupees(c.includesGst ? c.valueExGst : c.billed)} />
        {c.portions.map((p) => (
          <Line
            key={p.from} value={`${pts2(p.points)} pts`}
            label={single ? 'Points on the value' : `${wholeRupees(p.from)} to ${wholeRupees(p.to)}`}
            note={`${rupees(p.to - p.from)} × ${c.pointsPerRupee} points per rupee${p.multiplier !== 1 ? ` × ${p.multiplier} for a bigger order` : ''}`}
          />
        ))}
        <Line label={c.discountPercent > 0 ? `Discount of ${c.discountPercent}%` : 'No discount'} note={`You keep ${percent(c.discountKeep)} of the points`} value={`× ${c.discountKeep}`} />
        {c.specialSourcing && <Line label="Urgent or sub-dealer order" note={`You keep ${percent(c.sourcingKeep)} of the points`} value={`× ${c.sourcingKeep}`} />}
        {(c.discountKeep !== 1 || c.sourcingKeep !== 1) && <Line label="Points kept" value={`${pts2(c.corePoints)} pts`} />}
        {c.priorityPoints > 0 && <Line label="Priority product" value={`+ ${pts2(c.priorityPoints)} pts`} />}
        {options.perOrderBonus > 0 && (
          <Line
            label="Bonus for a paid order" value={`+ ${pts2(c.orderBonus)} pts`}
            note={c.orderBonus ? undefined : `Only for orders from ${rupees(options.perOrderBonusMinValue)} before GST`}
          />
        )}
        <Line strong label="Total points earned" value={`${pts2(c.total)} pts`} />
      </dl>

      <div className="mt-4 grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-lg bg-gray-50 p-3 text-center">
        <Side title="Now" s={current} />
        <ArrowRight className="h-5 w-5 text-gray-500" aria-label="becomes" />
        <Side title="After this sale" s={after} />
      </div>
    </section>
  );
}

function Side({ title, s }: { title: string; s: Standing }) {
  return (
    <div className="min-w-0 space-y-1">
      <p className="text-xs font-medium text-gray-600">{title}</p>
      <p className="font-bold tabular-nums text-gray-900">{points(s.points)} pts</p>
      <p><Level slab={s.slab} /></p>
      <p className="text-xs text-gray-700">Incentive {rupees(s.payout)}</p>
    </div>
  );
}

function Line({ label, value, note, strong }: { label: string; value: string; note?: string; strong?: boolean }) {
  return (
    <div className={`flex items-start justify-between gap-4 py-2 ${strong ? 'text-base font-bold text-gray-900' : 'text-gray-800'}`}>
      <dt className="min-w-0">{label}{note && <span className="block text-xs text-gray-600">{note}</span>}</dt>
      <dd className="shrink-0 text-right font-medium tabular-nums">{value}</dd>
    </div>
  );
}

const gstWords = (data: PointsEstimate) => (data.includesGst ? `with ${percent(data.options.gstRate)} GST` : 'before GST');

/** "one more order of ₹X, or 4 more orders like this one (₹Y in all)". */
function salesWords(sales: SalesNeeded): string {
  const one = sales.oneOrder === null ? null : `one more order of ${wholeRupees(sales.oneOrder)}`;
  const same = sales.sameOrders && `${sales.sameOrders.count.toLocaleString('en-IN')} more ${sales.sameOrders.count === 1 ? 'order' : 'orders'} like this one (${wholeRupees(sales.sameOrders.total)} in all)`;
  return [one, same].filter(Boolean).join(', or ') || 'not reachable with these details';
}

/** Where I am, where this sale would take me, and what is left after that. */
function NextLevel({ data, withSale }: { data: PointsEstimate; withSale: boolean }) {
  const { current } = data;
  const after = withSale ? data.after : null;
  const next = current.next;
  const from = data.levels.find((l) => l.name === current.slab)?.minPoints ?? 0;
  const now = levelProgress(current.points, from, next?.minPoints ?? null);
  const then = after ? levelProgress(after.points, from, next?.minPoints ?? null) : now;
  const afterNext = after?.next ?? null;
  return (
    <section className={CARD} aria-labelledby="calc-next">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="calc-next" className="text-lg font-semibold text-gray-900">Your level in {monthLabel(data.month)}</h2>
        <Level slab={current.slab} />
      </div>
      <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-2xl font-bold tabular-nums text-gray-900">{points(current.points)} <span className="text-base font-semibold">points now</span></p>
        <p className="text-sm font-medium text-gray-800">{next ? `${points(next.pointsToGo)} points to ${next.name}` : 'You are at the top level'}</p>
      </div>
      <div className="relative mt-2 h-4 overflow-hidden rounded-full bg-gray-200" role="progressbar" aria-label={next ? `Progress to ${next.name}` : 'Top level reached'} aria-valuenow={Math.round(now)} aria-valuemin={0} aria-valuemax={100}>
        {after && <div className="absolute inset-y-0 left-0 rounded-full bg-blue-300 transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${then}%` }} />}
        <div className="absolute inset-y-0 left-0 rounded-full bg-blue-600 transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${now}%` }} />
      </div>
      {next && (
        <div className="mt-1.5 flex justify-between gap-3 text-xs tabular-nums text-gray-600">
          <span>{current.slab ? `${current.slab} ${points(from)}` : '0'}</span>
          {after && <span>Light part: this sale</span>}
          <span>{next.name} {points(next.minPoints)}</span>
        </div>
      )}
      <div className="mt-3 space-y-1.5 text-sm text-gray-800">
        {next && <p><b>From today, to reach {next.name}:</b> {salesWords(next.sales)}, {gstWords(data)}.</p>}
        {after && (afterNext
          ? <p><b>After this sale:</b> {points(afterNext.pointsToGo)} more points to {afterNext.name}. That is {salesWords(afterNext.sales)}, {gstWords(data)}.</p>
          : next && <p><b>After this sale:</b> you would be at the top level.</p>)}
      </div>
    </section>
  );
}

function Levels({ data, withSale }: { data: PointsEstimate; withSale: boolean }) {
  const after = withSale ? data.after : null;
  const head = 'text-xs font-semibold text-gray-600';
  const cols = `md:grid md:items-center md:gap-3 ${after ? 'md:grid-cols-[1.4fr_1fr_0.8fr_1fr_1.2fr_1.4fr]' : 'md:grid-cols-[1.4fr_1fr_0.8fr_1fr_1.2fr]'}`;
  // `wideOnly`: an empty table cell on a wide screen, nothing on a phone card.
  const cell = (label: string, value: ReactNode, wideOnly = false) => (
    <p className={`justify-between gap-3 text-sm tabular-nums text-gray-800 md:block md:text-right ${wideOnly ? 'hidden' : 'flex'}`}><span className="text-gray-600 md:hidden">{label}</span><span>{value}</span></p>
  );
  return (
    <section className={CARD} aria-labelledby="calc-levels">
      <h2 id="calc-levels" className="text-lg font-semibold text-gray-900">All levels</h2>
      <p className="mt-0.5 text-sm text-gray-600">The level you finish the month in sets the rate for all your points. Below {data.levels[0]?.name} nothing is paid.</p>
      <div className={`mt-3 hidden px-3 pb-2 ${cols} ${head}`} aria-hidden="true">
        <span>Level</span><span className="text-right">Points needed</span><span className="text-right">Per point</span><span className="text-right">Points to go</span><span className="text-right">In one more order</span>{after && <span className="text-right">In orders like this</span>}
      </div>
      <ul className="mt-3 space-y-2 md:mt-0 md:space-y-0 md:divide-y md:divide-gray-100">
        {data.levels.map((l) => {
          const isNow = l.name === data.current.slab;
          const isAfter = !!after && l.name === after.slab && !isNow;
          return (
            <li key={l.name} aria-current={isNow ? 'true' : undefined} className={`space-y-1 rounded-lg border p-3 md:space-y-0 md:rounded-none md:border-0 ${cols} ${isNow ? 'border-blue-600 bg-blue-50' : 'border-gray-200'}`}>
              <p className="flex flex-wrap items-center gap-2">
                <LevelBadge level={l.name} />
                {isNow && <span className="text-xs font-semibold text-blue-800">You are here</span>}
                {isAfter && <span className="text-xs font-semibold text-blue-700">After this sale</span>}
              </p>
              {cell('Points needed', points(l.minPoints))}
              {cell('Per point', rate(l.ratePerPoint))}
              {cell('Points to go', l.sales ? points(l.pointsToGo) : 'Reached')}
              {cell('In one more order', !l.sales ? '–' : l.sales.oneOrder === null ? 'Not reachable' : wholeRupees(l.sales.oneOrder), !l.sales)}
              {after && cell('In orders like this', l.sales?.sameOrders ? `${l.sales.sameOrders.count.toLocaleString('en-IN')} (${wholeRupees(l.sales.sameOrders.total)})` : '–', !l.sales)}
            </li>
          );
        })}
      </ul>
      <p className="mt-3 flex gap-2 text-sm text-gray-700">
        <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>Sales amounts are {gstWords(data)}, counted from the points you have now{data.usesDetails ? ', with the discount and details you chose' : ', with no discount'}. Points are worked out order by order, so several smaller orders and one big order of the same total do not give the same points.</span>
      </p>
    </section>
  );
}

/** The month factors, in words: they are already inside the figures above. */
function MonthEndNotes({ data }: { data: PointsEstimate }) {
  const { policy: p, current } = data;
  const applied = [
    current.returnFactor !== 1 ? `returns × ${current.returnFactor}` : null,
    current.ratingFactor !== 1 ? `customer ratings × ${current.ratingFactor}` : null,
  ].filter(Boolean).join(' and ');
  return (
    <section className={`${CARD} text-sm text-gray-800`} aria-labelledby="calc-notes">
      <h2 id="calc-notes" className="text-lg font-semibold text-gray-900">What can still change by month-end</h2>
      <ul className="mt-2 list-disc space-y-1.5 pl-5">
        <li>Points are added only when the payment is verified.</li>
        <li>If a return is raised within {p.returnWindowDays} days of payment and refunded, its points are taken back.</li>
        <li>If more than {p.returnRateThresholdPercent}% of your month&apos;s orders are returned, the month&apos;s points are multiplied by {p.returnPenaltyMultiplier}.</li>
        <li>With {p.rating.minCount} or more customer ratings, an average of {p.rating.highAvg} stars or more multiplies the points by {p.rating.highMultiplier}. Below {p.rating.lowAvg} stars it multiplies them by {p.rating.lowMultiplier}.</li>
      </ul>
      <p className="mt-2">{applied ? <>Your points above already include this month&apos;s <b>{applied}</b>.</> : 'None of these is changing your points right now.'}</p>
    </section>
  );
}
