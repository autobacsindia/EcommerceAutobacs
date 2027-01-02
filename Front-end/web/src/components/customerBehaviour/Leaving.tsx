import { ArrowRight } from 'lucide-react';
import { Card, Table } from './parts';
import type { Action, ActionRow, Area, LeavingRow, Reason, RouteRow } from './types';
import { ACTIONS, AREAS, areaName, num, REASONS, share, SURE } from './words';

const percent = (part: number, whole: number) => share(whole ? Math.round((part / whole) * 1000) / 10 : null);
const link = 'text-left text-blue-700 hover:underline';

export function Sure({ reason }: { reason: Reason }) {
  const { sure } = REASONS[reason];
  const look = sure === 'recorded' ? 'bg-red-100 text-red-800' : sure === 'clue' ? 'bg-amber-100 text-amber-900' : 'bg-gray-100 text-gray-700';
  return <span className={`whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-medium ${look}`}>{SURE[sure]}</span>;
}

/** Each part of the website where visits ended, with the reasons under it. */
export function Leaving({ rows, onPick }: { rows: LeavingRow[]; onPick: (area: Area, reason?: Reason) => void }) {
  const all = rows.reduce((n, r) => n + r.visits, 0);
  return (
    <Card title="Where people leave, and why"
      hint="Visits without an order. Recorded: the website saw it happen just before they left. Clue: only what they were doing. Not known: they left and nothing tells us why. Choose a row to see only those visits.">
      {!rows.length && <p className="py-4 text-sm text-gray-500">Nothing recorded for these dates.</p>}
      <ul className="grid gap-x-8 gap-y-5 lg:grid-cols-2">
        {rows.map((r) => (
          <li key={r.area} className="min-w-0">
            <div className="flex items-baseline justify-between gap-3 border-b border-gray-200 pb-1 text-sm">
              <button type="button" onClick={() => onPick(r.area)} className={`${link} font-semibold`}>Left at: {AREAS[r.area]}</button>
              <span className="whitespace-nowrap tabular-nums text-gray-600"><strong className="font-semibold text-gray-900">{num(r.visits)}</strong> · {percent(r.visits, all)}</span>
            </div>
            <ul className="mt-1.5 space-y-1.5">
              {r.reasons.map(({ reason, visits }) => (
                <li key={reason} className="flex items-start justify-between gap-3 text-sm">
                  <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                    <button type="button" onClick={() => onPick(r.area, reason)} className={link}>{REASONS[reason].name}</button>
                    {reason !== 'unknown' && <Sure reason={reason} />}
                  </span>
                  <span className="tabular-nums text-gray-800">{num(visits)}</span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export const Routes = ({ rows }: { rows: RouteRow[] }) => (
  <Card title="Most common routes" hint="The parts of the website people went through, in order. Numbers are visits.">
    <Table rows={rows} rowKey={(r) => r.route.join('>')} columns={[
      { head: 'Route', cell: (r) => (
        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
          {r.route.map((area, i) => (
            <span key={i} className="inline-flex items-center gap-1.5">
              {i > 0 && <ArrowRight className="h-3.5 w-3.5 shrink-0 text-gray-400" aria-label="then" />}{areaName(area)}
            </span>
          ))}
        </span>
      ) },
      { head: 'Visits', right: true, cell: (r) => num(r.visits) },
      { head: 'Bought', right: true, cell: (r) => num(r.bought) },
    ]} />
  </Card>
);

export const Actions = ({ rows, visits, onPick }: { rows: ActionRow[]; visits: number; onPick: (key: Action) => void }) => (
  <Card title="What people did" hint="Visits in which each thing happened at least once. Choose one to see only those visits.">
    <Table rows={rows} rowKey={(r) => r.key} columns={[
      { head: 'Action', cell: (r) => <button type="button" onClick={() => onPick(r.key)} className={link}>{ACTIONS[r.key]}</button> },
      { head: 'Visits', right: true, cell: (r) => num(r.visits) },
      { head: 'Share', right: true, cell: (r) => percent(r.visits, visits) },
      { head: 'Bought', right: true, cell: (r) => num(r.bought) },
    ]} />
  </Card>
);
