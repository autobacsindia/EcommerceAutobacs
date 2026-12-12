'use client';

import { Plus, Trash2 } from 'lucide-react';
import {
  autoRoundOff, emptyRow, rupeesInWords, rupeesText,
  type CustomDraft, type CustomFigures, type CustomOptions, type CustomRowDraft,
} from './customPayment';
import { DateField } from '@/components/ui/DateField';

const input = 'w-full rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100';
const label = 'mb-1 block text-xs font-semibold uppercase tracking-wide text-gray-500';

/**
 * The Custom payment's own boxes (accounts): date, mode, category, then rows of
 * description × qty × rate with optional GST % and discount, and the totals.
 *
 * The figures shown are a PREVIEW (customPayment.ts `figures`). The server works
 * them out again from the rows and refuses the save if its total differs.
 * "Pay to", reference, notes and bills are the expense form's own boxes.
 */
export default function CustomPaymentFields({ value, onChange, options, figures: f }: {
  value: CustomDraft;
  onChange: (d: CustomDraft) => void;
  options: CustomOptions;
  figures: CustomFigures;
}) {
  const d = value;
  const set = <K extends keyof CustomDraft>(k: K, v: CustomDraft[K]) => onChange({ ...d, [k]: v });
  const setRow = (key: string, patch: Partial<CustomRowDraft>) => set('rows', d.rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const removeRow = (key: string) => set('rows', d.rows.length > 1 ? d.rows.filter((r) => r.key !== key) : [emptyRow()]);
  const full = d.rows.length >= options.maxRows;
  const words = f.totalPaise >= 100 ? rupeesInWords(f.totalPaise) : '';

  return (
    <fieldset className="space-y-4 rounded-lg border border-gray-200 bg-gray-50/60 p-3" aria-label="Custom payment">
      <legend className="px-1 text-sm font-semibold text-gray-900">Custom payment</legend>

      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className={label} htmlFor="cp-on">Date</label>
          <DateField id="cp-on" className={input} required value={d.on} onChange={(v) => set('on', v)} />
        </div>
        <div>
          <label className={label} htmlFor="cp-mode">Payment mode</label>
          <select id="cp-mode" className={input} required value={d.mode} onChange={(e) => set('mode', e.target.value)}>
            <option value="" disabled>Choose…</option>
            {options.modes.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
          {d.mode === 'other' && (
            <input aria-label="Other payment mode" className={`${input} mt-2`} maxLength={60} value={d.modeOther}
              onChange={(e) => set('modeOther', e.target.value)} placeholder="e.g. Demand draft" />
          )}
        </div>
        <div>
          <label className={label} htmlFor="cp-label">Category</label>
          <input id="cp-label" className={input} required maxLength={60} list="cp-labels" value={d.label}
            onChange={(e) => set('label', e.target.value)} placeholder="e.g. Office repair" autoComplete="off" />
          <datalist id="cp-labels">{options.labels.map((l) => <option key={l} value={l} />)}</datalist>
        </div>
      </div>

      <div>
        <span className={label}>Items</span>
        {/* Wide screens: a table-like grid. Phones: each row stacks. */}
        <div className="hidden grid-cols-[minmax(0,3fr)_5rem_7rem_5rem_6rem_7rem_2rem] gap-2 px-1 text-xs font-semibold text-gray-500 md:grid">
          <span>Description</span><span>Qty</span><span>Rate (₹)</span><span>GST %</span><span>Discount (₹)</span><span className="text-right">Amount</span><span />
        </div>
        <ol className="space-y-2">
          {d.rows.map((r, i) => {
            const rf = f.rows[i];
            return (
              <li key={r.key} aria-label={`Row ${i + 1}`}
                className="grid grid-cols-2 gap-2 rounded-lg border border-gray-200 bg-white p-2 md:grid-cols-[minmax(0,3fr)_5rem_7rem_5rem_6rem_7rem_2rem] md:items-center md:border-0 md:bg-transparent md:p-1">
                <input aria-label={`Row ${i + 1} description`} className={`${input} col-span-2 md:col-span-1`} maxLength={200}
                  value={r.description} onChange={(e) => setRow(r.key, { description: e.target.value })} placeholder="What it is for" />
                <input aria-label={`Row ${i + 1} quantity`} className={input} inputMode="decimal" value={r.qty}
                  onChange={(e) => setRow(r.key, { qty: e.target.value })} placeholder="Qty" />
                <input aria-label={`Row ${i + 1} rate`} className={input} inputMode="decimal" value={r.rate}
                  onChange={(e) => setRow(r.key, { rate: e.target.value })} placeholder="Rate" />
                <input aria-label={`Row ${i + 1} GST %`} className={input} inputMode="decimal" list="cp-gst" value={r.gstPct}
                  onChange={(e) => setRow(r.key, { gstPct: e.target.value })} placeholder="GST %" />
                <input aria-label={`Row ${i + 1} discount`} className={input} inputMode="decimal" value={r.discount}
                  onChange={(e) => setRow(r.key, { discount: e.target.value })} placeholder="Discount" />
                <output aria-label={`Row ${i + 1} amount`} className="self-center text-right text-sm font-medium text-gray-900">
                  {rf ? rupeesText(rf.totalPaise) : '—'}
                </output>
                <button type="button" onClick={() => removeRow(r.key)} aria-label={`Remove row ${i + 1}`}
                  className="justify-self-end rounded p-1.5 text-gray-500 hover:bg-red-50 hover:text-red-700">
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            );
          })}
        </ol>
        <datalist id="cp-gst">{options.gstRates.map((g) => <option key={g} value={String(g)} />)}</datalist>
        <button type="button" disabled={full} onClick={() => set('rows', [...d.rows, emptyRow()])}
          className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-50">
          <Plus className="h-4 w-4" /> Add row
        </button>
        {full && <p className="mt-1 text-xs text-gray-500">At most {options.maxRows} rows on one payment.</p>}
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className={label} htmlFor="cp-extra-label">Extra charge / deduction (optional)</label>
          <input id="cp-extra-label" className={input} maxLength={60} value={d.extraLabel}
            onChange={(e) => set('extraLabel', e.target.value)} placeholder="e.g. Delivery, or TDS" />
        </div>
        <div>
          <label className={label} htmlFor="cp-extra">Its amount (₹, − to deduct)</label>
          <input id="cp-extra" className={input} inputMode="decimal" value={d.extra} onChange={(e) => set('extra', e.target.value)} placeholder="e.g. 150 or -50" />
        </div>
        <div>
          <label className={label} htmlFor="cp-round">Round-off (₹, optional)</label>
          <div className="flex gap-2">
            <input id="cp-round" className={input} inputMode="decimal" value={d.roundOff} onChange={(e) => set('roundOff', e.target.value)} placeholder="e.g. -0.40" />
            <button type="button" onClick={() => set('roundOff', autoRoundOff(d))}
              className="shrink-0 rounded-lg border border-gray-300 bg-white px-2 text-xs font-medium text-gray-700 hover:bg-gray-50">Round</button>
          </div>
        </div>
      </div>

      <dl aria-label="Totals" className="ml-auto max-w-xs space-y-1 text-sm">
        <Line name="Subtotal" paise={f.subtotalPaise} />
        {f.discountPaise > 0 && <Line name="Discount" paise={-f.discountPaise} />}
        {f.gstPaise > 0 && <Line name="GST" paise={f.gstPaise} />}
        {f.extraPaise !== 0 && <Line name={d.extraLabel.trim() || 'Extra'} paise={f.extraPaise} />}
        {f.roundOffPaise !== 0 && <Line name="Round-off" paise={f.roundOffPaise} />}
        <div className="flex justify-between border-t border-gray-300 pt-1 text-base font-semibold text-gray-900">
          <dt>Total</dt><dd aria-label="Grand total">{rupeesText(f.totalPaise)}</dd>
        </div>
        {words && <p className="text-right text-xs text-gray-600">{words}</p>}
      </dl>
      <p className="text-xs text-gray-500">The total is worked out again by the server when you send it — it is what accounts approves and the admin pays.</p>
    </fieldset>
  );
}

function Line({ name, paise }: { name: string; paise: number }) {
  return (
    <div className="flex justify-between text-gray-700"><dt>{name}</dt><dd>{rupeesText(paise)}</dd></div>
  );
}
