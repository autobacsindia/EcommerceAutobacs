'use client';

import { useEffect, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileText, Loader2, X } from 'lucide-react';
import { formatDateIST, formatDateTimeIST } from '@/lib/datetime';
import { errorMessage, rupees } from './api';
import { customerMoneyKeys, getOrderMoney, moneyFileHref } from './customerMoney';
import { moneyTone } from './CustomerMoneyList';

/** The server's word for a payment row, in ours. */
const PAYMENT_STATUS: Record<string, string> = {
  completed: 'Paid', pending: 'Waiting', processing: 'Waiting', failed: 'Failed', refunded: 'Refunded', cancelled: 'Cancelled',
  confirmed: 'Confirmed', rejected: 'Rejected', withdrawn: 'Withdrawn',
};
const METHOD: Record<string, string> = {
  credit_card: 'Credit card', debit_card: 'Debit card', upi: 'UPI', net_banking: 'Net banking', wallet: 'Wallet', cod: 'Cash on delivery', emi: 'EMI', other: 'Other',
};
const joined = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' · ');

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">{title}</h3>
      {children}
    </section>
  );
}

function Line({ title, amount, tone, status, children }: { title: string; amount: string; tone?: string; status?: string; children?: ReactNode }) {
  return (
    <li className="rounded-lg border border-gray-200 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-gray-900">{title}</span>
        <span className="flex items-center gap-2">
          <span className="font-semibold text-gray-900">{amount}</span>
          {status && <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${moneyTone(tone ?? '')}`}>{status}</span>}
        </span>
      </div>
      <div className="mt-1 space-y-0.5 break-words text-xs text-gray-600">{children}</div>
    </li>
  );
}

/** One order's money: what came in, what went back, and what happened, oldest first. No actions. */
export default function OrderMoneyDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useQuery({ queryKey: customerMoneyKeys.one(id), queryFn: () => getOrderMoney(id) });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const o = q.data?.order;
  const totals: [string, number][] = o ? ([
    ['Order total', o.money.orderTotal], ['Extra charges paid', o.money.extrasPaid], ['Received', o.money.received], ['Still to collect', o.money.toCollect],
    ['Refund being sent', o.money.refundInProgress], ['Refunded', o.money.refunded],
  ] as [string, number][]).filter(([label, n]) => n > 0 || label === 'Order total' || label === 'Received') : [];

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onClose}>
      <aside className="h-full w-full max-w-xl overflow-y-auto bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()} aria-label="Customer money">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">{o ? joined(`Order ${o.orderNumber}`, o.customer) : 'Customer money'}</h2>
            {o && <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${moneyTone(o.status)}`}>{o.statusLabel}</span>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100"><X className="h-5 w-5" /></button>
        </div>

        {q.isPending && <p className="flex items-center gap-2 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>}
        {q.isError && <p role="alert" className="text-sm text-red-700">{errorMessage(q.error, 'Could not load this order’s money.')}</p>}
        {o && (
          <div className="space-y-6">
            <p className="rounded-lg bg-sky-50 p-3 text-sm text-sky-900">View only. Accounts and the admin confirm payments and send refunds.</p>
            <dl className="space-y-1 rounded-xl bg-gray-50 p-4 text-sm">
              {totals.map(([label, n]) => (
                <div key={label} className="flex justify-between gap-4"><dt className="text-gray-600">{label}</dt><dd className="font-semibold text-gray-900">{rupees(n)}</dd></div>
              ))}
              <div className="flex justify-between gap-4"><dt className="text-gray-600">Ordered</dt><dd>{formatDateTimeIST(o.placedAt)}</dd></div>
              {o.paidAt && <div className="flex justify-between gap-4"><dt className="text-gray-600">Paid</dt><dd>{formatDateTimeIST(o.paidAt)}</dd></div>}
              <div className="flex justify-between gap-4"><dt className="text-gray-600">Order is now</dt><dd>{o.orderStatusLabel}</dd></div>
            </dl>

            <Section title="Paid by the customer">
              {o.payments.length === 0 && <p className="text-sm text-gray-500">{o.paidAt ? 'Marked paid, with no separate payment record.' : 'Nothing paid yet.'}</p>}
              <ul className="space-y-2">
                {o.payments.map((p) => (
                  <Line key={p.id} title={p.label} amount={rupees(p.amount)} tone={p.status} status={PAYMENT_STATUS[p.status] ?? p.status}>
                    <p>{joined(METHOD[p.method] ?? p.method, p.reference && `Ref ${p.reference}`, formatDateIST(p.at))}</p>
                    {p.recordedBy && <p>Recorded by {joined(p.recordedBy, p.recordedAt && formatDateTimeIST(p.recordedAt))}</p>}
                    {p.checkedBy && <p>Checked by {joined(p.checkedBy, p.checkedAt && formatDateTimeIST(p.checkedAt))}</p>}
                    {p.note && <p className="italic">“{p.note}”</p>}
                    {p.refunded > 0 && <p>{rupees(p.refunded)} of this was refunded</p>}
                    {(p.files ?? []).map((f, i) => (
                      <a key={f.id} href={moneyFileHref(p.id, f.id)} target="_blank" rel="noreferrer" className="mr-3 inline-flex items-center gap-1 text-blue-700 underline">
                        <FileText className="h-3.5 w-3.5" /> Payment screenshot{(p.files ?? []).length > 1 ? ` ${i + 1}` : ''}
                      </a>
                    ))}
                  </Line>
                ))}
                {o.attempts.map((a, i) => (
                  <Line key={`a${i}`} title="Payment did not go through" amount={a.amount === null ? '' : rupees(a.amount)} tone="failed" status="Failed">
                    <p>{joined(formatDateTimeIST(a.at), METHOD[a.method] ?? a.method, a.why)}</p>
                  </Line>
                ))}
              </ul>
            </Section>

            {o.extras.length > 0 && (
              <Section title="Extra charges">
                <ul className="space-y-2">{o.extras.map((e) => <Line key={e.id} title={`Extra ${e.sequence}`} amount={rupees(e.amount)}><p>{joined(e.statusLabel, e.reason)}</p></Line>)}</ul>
              </Section>
            )}

            {o.refunds.length > 0 && (
              <Section title="Refunds to the customer">
                <ul className="space-y-2">
                  {o.refunds.map((r, i) => (
                    <Line key={i} title={r.label} amount={rupees(r.amount)} tone={r.status} status={r.statusLabel}>
                      <p>{joined(r.method, r.reference && `Ref ${r.reference}`, r.paidAt && formatDateTimeIST(r.paidAt), r.by && `by ${r.by}`)}</p>
                      {r.problem && <p className="text-red-700">{r.problem}</p>}
                      {r.undoneAt && <p>An earlier refund record was taken back on {formatDateTimeIST(r.undoneAt)}</p>}
                    </Line>
                  ))}
                </ul>
              </Section>
            )}

            {o.moved.length > 0 && (
              <Section title="Moved between orders">
                <ul className="space-y-2">
                  {o.moved.map((m, i) => (
                    <Line key={i} title={m.way === 'out' ? `Moved to order ${m.orderNumber}` : `Came from order ${m.orderNumber}`} amount={rupees(m.amount)}>
                      <p>{joined(formatDateTimeIST(m.at), m.by, m.reason)}</p>
                      {m.undoneAt && <p>Undone on {formatDateTimeIST(m.undoneAt)}</p>}
                    </Line>
                  ))}
                </ul>
              </Section>
            )}

            <Section title="History">
              <ol className="space-y-2 border-l border-gray-200 pl-4">
                {o.timeline.map((e, i) => (
                  <li key={i} className="text-sm">
                    <p className="font-medium text-gray-900">{e.what}{e.who && <span className="font-normal text-gray-500"> · {e.who}</span>}</p>
                    <p className="text-xs text-gray-500">{formatDateTimeIST(e.at)}</p>
                    {e.note && <p className="break-words text-xs italic text-gray-600">“{e.note}”</p>}
                  </li>
                ))}
              </ol>
            </Section>
          </div>
        )}
      </aside>
    </div>
  );
}
