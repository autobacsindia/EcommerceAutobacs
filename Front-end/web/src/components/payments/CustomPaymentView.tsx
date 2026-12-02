import { formatDateIST } from '@/lib/datetime';
import { rupeesInWords, type CustomPayment } from './customPayment';

const r2 = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qtyText = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 3 });

/** A saved custom payment's rows and figures — exactly as the server worked them out. */
export default function CustomPaymentView({ c }: { c: CustomPayment }) {
  const sums: [string, number][] = [
    ['Subtotal', c.subtotal],
    ...(c.discount ? [['Discount', -c.discount] as [string, number]] : []),
    ...(c.gst ? [['GST', c.gst] as [string, number]] : []),
    ...(c.extra ? [[c.extraLabel || 'Extra', c.extra] as [string, number]] : []),
    ...(c.roundOff ? [['Round-off', c.roundOff] as [string, number]] : []),
  ];
  return (
    <section aria-label="Custom payment breakdown" className="rounded-xl border border-gray-200 p-3 text-sm">
      <p className="mb-2 text-gray-700">
        <span className="rounded bg-violet-100 px-1.5 py-0.5 text-xs font-semibold text-violet-800">Custom</span>{' '}
        {c.label} · {c.modeLabel} · {formatDateIST(c.on)}
      </p>
      {/* Phones: one card per item. */}
      <ol aria-label="Items" className="space-y-1.5 sm:hidden">
        {c.rows.map((row, i) => (
          <li key={i} className="rounded-lg bg-gray-50 px-2.5 py-2">
            <div className="flex items-start justify-between gap-3">
              <span className="min-w-0 break-words text-gray-900">{row.description}</span>
              <span className="shrink-0 font-medium text-gray-900">₹{r2(row.amount)}</span>
            </div>
            <p className="text-xs text-gray-600">
              {qtyText(row.qty)} × ₹{r2(row.rate)}
              {row.discount ? ` · − ₹${r2(row.discount)} discount` : ''}
              {row.gstPct ? ` · + ₹${r2(row.gst)} GST (${row.gstPct}%)` : ''}
            </p>
          </li>
        ))}
      </ol>
      <div className="hidden overflow-x-auto sm:block">
        <table className="w-full min-w-[32rem] text-left">
          <thead className="text-xs text-gray-500">
            <tr><th className="py-1 font-semibold">Description</th><th className="py-1 text-right font-semibold">Qty</th><th className="py-1 text-right font-semibold">Rate</th>
              <th className="py-1 text-right font-semibold">Discount</th><th className="py-1 text-right font-semibold">GST</th><th className="py-1 text-right font-semibold">Amount</th></tr>
          </thead>
          <tbody>
            {c.rows.map((row, i) => (
              <tr key={i} className="border-t border-gray-100">
                <td className="py-1 pr-2 text-gray-900">{row.description}</td>
                <td className="py-1 text-right">{qtyText(row.qty)}</td>
                <td className="py-1 text-right">₹{r2(row.rate)}</td>
                <td className="py-1 text-right">{row.discount ? `₹${r2(row.discount)}` : '—'}</td>
                <td className="py-1 text-right">{row.gstPct ? `₹${r2(row.gst)} (${row.gstPct}%)` : '—'}</td>
                <td className="py-1 text-right font-medium">₹{r2(row.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="ml-auto mt-2 max-w-xs space-y-0.5">
        {sums.map(([k, v]) => (
          <div key={k} className="flex justify-between text-gray-700"><dt>{k}</dt><dd>{v < 0 ? '−' : ''}₹{r2(Math.abs(v))}</dd></div>
        ))}
        <div className="flex justify-between border-t border-gray-300 pt-1 font-semibold text-gray-900"><dt>Total</dt><dd>₹{r2(c.total)}</dd></div>
        <p className="text-right text-xs text-gray-600">{rupeesInWords(Math.round(c.total * 100))}</p>
      </dl>
    </section>
  );
}
