'use client';

// Loaded only when the page needs it (next/dynamic), so recharts stays out of the panel's first download.
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { dayName } from './words';

const axis = { fontSize: 12, stroke: 'var(--cb-axis)', tickLine: false } as const;
const box = { background: 'var(--cb-surface)', border: '1px solid var(--cb-grid)', borderRadius: 8, color: 'var(--cb-text)', fontSize: 13 };

/** One measure per chart: visitors and carts are too different in size to share an axis. */
export default function DayChart({ rows, x, field, name, color, kind, label = dayName }: {
  rows: object[]; x: string; field: string; name: string; color: string; kind: 'line' | 'bar';
  /** How a day is written under the chart and in the pop-up: "week from 11 Jan", "Jan 2027". */
  label?: (day: string) => string;
}) {
  const shared = (
    <>
      <CartesianGrid vertical={false} stroke="var(--cb-grid)" />
      <XAxis dataKey={x} tickFormatter={label} minTickGap={24} {...axis} />
      <YAxis allowDecimals={false} width={40} axisLine={false} {...axis} />
      <Tooltip labelFormatter={(d) => label(String(d))} contentStyle={box} itemStyle={{ color: 'var(--cb-text)' }} cursor={{ fill: 'var(--cb-grid)', stroke: 'var(--cb-axis)', fillOpacity: 0.5 }} />
    </>
  );
  const margin = { top: 8, right: 8, bottom: 0, left: 0 };
  return (
    <ResponsiveContainer width="100%" height={200}>
      {kind === 'line' ? (
        <LineChart data={rows} margin={margin}>
          {shared}
          <Line dataKey={field} name={name} stroke={color} strokeWidth={2} dot={rows.length < 15 ? { r: 4, fill: color, strokeWidth: 0 } : false} isAnimationActive={false} />
        </LineChart>
      ) : (
        <BarChart data={rows} margin={margin}>
          {shared}
          <Bar dataKey={field} name={name} fill={color} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
        </BarChart>
      )}
    </ResponsiveContainer>
  );
}
