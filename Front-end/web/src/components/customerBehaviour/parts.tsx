import type { ReactNode } from 'react';

export function Card({ title, hint, children, id }: { title: string; hint?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section id={id} aria-label={title} className="min-w-0 rounded-lg border border-gray-200 bg-white p-4 sm:p-5">
      <h2 className="text-base font-semibold text-gray-900">{title}</h2>
      {hint && <p className="mt-0.5 text-[13px] text-gray-600">{hint}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

export function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-gray-200 bg-white p-3.5">
      <dt className="text-[13px] text-gray-600">{label}</dt>
      <dd className="mt-0.5 text-2xl font-semibold tabular-nums text-gray-900">{value}</dd>
      {note && <dd className="mt-0.5 text-xs text-gray-500">{note}</dd>}
    </div>
  );
}

export interface Column<T> { head: string; cell: (row: T) => ReactNode; right?: boolean }

export function Table<T>({ rows, columns, rowKey, empty = 'Nothing recorded for these dates.' }: {
  rows: T[]; columns: Column<T>[]; rowKey: (row: T) => string; empty?: string;
}) {
  if (!rows.length) return <p className="py-4 text-sm text-gray-500">{empty}</p>;
  return (
    <div className="-mx-1 overflow-x-auto px-1">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-gray-200 text-left text-xs text-gray-500">
            {columns.map((c) => <th key={c.head} scope="col" className={`pb-2 pr-3 font-medium last:pr-0 ${c.right ? 'text-right' : ''}`}>{c.head}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {rows.map((row) => (
            <tr key={rowKey(row)} className="align-top">
              {columns.map((c) => <td key={c.head} className={`break-words py-2 pr-3 text-gray-800 last:pr-0 ${c.right ? 'whitespace-nowrap text-right tabular-nums' : ''}`}>{c.cell(row)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
