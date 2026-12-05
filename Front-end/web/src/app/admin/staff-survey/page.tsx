'use client';

import { useQuery } from '@tanstack/react-query';
import { Lock, RefreshCw } from 'lucide-react';
import apiClient from '@/lib/api-client';
import { staffSurveyKeys } from '@/hooks/queries/keys';

/**
 * Results of the anonymous year-end staff survey (/thank-you-2026).
 *
 * Admin only (the whole /admin panel is). The replies carry no name, email,
 * login or time of day; written answers come back shuffled, and a section's
 * written answers stay hidden until enough people answered it that a lone
 * reply can't be traced (the server decides — `minForText`).
 */

type Dist = Record<string, number>;
type Rated = { average: number | null; distribution: Dist };
type Person = {
  key: string;
  name: string;
  frequency: Record<'daily' | 'weekly' | 'rarely' | 'never', number>;
  ratedBy: number;
  supportive: Rated;
  reliable: Rated;
  best: string[] | null;
  better: string[] | null;
};
type Results = {
  total: number;
  minForText: number;
  company: {
    overall: Rated;
    missionClarity: Rated;
    recommend: Rated & { promoters: number; passives: number; detractors: number; enps: number | null };
    best: string[] | null;
    change: string[] | null;
  };
  people: Person[];
};

const fmt = (n: number | null) => (n === null ? '—' : n.toFixed(1));

function Bars({ dist, color }: { dist: Dist; color: string }) {
  const max = Math.max(1, ...Object.values(dist));
  return (
    <div className="mt-2 flex h-14 items-end gap-1" aria-hidden>
      {Object.entries(dist).map(([k, v]) => (
        <div key={k} className="flex flex-1 flex-col items-center gap-0.5">
          <div className="w-full rounded-t" style={{ height: `${(v / max) * 40}px`, minHeight: v ? 3 : 1, background: v ? color : '#E5E7EB' }} />
          <span className="text-[10px] text-gray-500">{k}</span>
        </div>
      ))}
    </div>
  );
}

function Stat({ label, value, sub, dist, color = '#3B9EE8' }: { label: string; value: string; sub?: string; dist?: Dist; color?: string }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</div>
      <div className="mt-1 text-2xl font-bold text-gray-900">{value}</div>
      {sub && <div className="text-xs text-gray-500">{sub}</div>}
      {dist && <Bars dist={dist} color={color} />}
    </div>
  );
}

function Quotes({ title, items, min }: { title: string; items: string[] | null; min: number }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      <div className="text-sm font-semibold text-gray-800">{title}</div>
      {items === null ? (
        <p className="mt-2 flex items-center gap-1.5 text-sm text-gray-500">
          <Lock className="h-3.5 w-3.5" /> Hidden until at least {min} people have answered, so no one can be identified.
        </p>
      ) : items.length === 0 ? (
        <p className="mt-2 text-sm text-gray-500">No written answers.</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {items.map((t, i) => (
            <li key={i} className="whitespace-pre-wrap rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-800">
              {t}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function StaffSurveyPage() {
  const { data, isLoading, isError, refetch, isFetching } = useQuery({
    queryKey: staffSurveyKeys.results(),
    queryFn: () => apiClient.get<{ data: Results }>('/surveys/year-end-2026/results'),
    select: (r) => r.data,
  });

  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Year-End 2026 staff survey</h1>
          <p className="mt-1 text-sm text-gray-600">
            Anonymous: no names, emails, logins or times are kept. Staff answer at{' '}
            <a href="/thank-you-2026" target="_blank" rel="noreferrer" className="font-medium text-blue-600 hover:underline">
              /thank-you-2026
            </a>
            . Written answers are shown in random order.
          </p>
        </div>
        <button
          type="button"
          onClick={() => refetch()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
        >
          <RefreshCw className={`h-4 w-4 ${isFetching ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {isLoading && <p className="mt-8 text-gray-500">Loading results…</p>}
      {isError && <p className="mt-8 text-red-600">Couldn’t load the results. Try Refresh.</p>}

      {data && (
        <>
          <section className="mt-6">
            <h2 className="mb-3 text-lg font-semibold text-gray-900">
              The company <span className="font-normal text-gray-500">· {data.total} {data.total === 1 ? 'reply' : 'replies'}</span>
            </h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Stat label="Overall year (1–5 ★)" value={fmt(data.company.overall.average)} dist={data.company.overall.distribution} />
              <Stat label="2031 mission clarity (1–5)" value={fmt(data.company.missionClarity.average)} dist={data.company.missionClarity.distribution} />
              <Stat
                label="eNPS (−100 to +100)"
                value={data.company.recommend.enps === null ? '—' : `${data.company.recommend.enps > 0 ? '+' : ''}${data.company.recommend.enps}`}
                sub={`${data.company.recommend.promoters} promoters · ${data.company.recommend.passives} passives · ${data.company.recommend.detractors} detractors`}
              />
              <Stat label="Recommend (0–10)" value={fmt(data.company.recommend.average)} dist={data.company.recommend.distribution} />
            </div>
            <div className="mt-3 grid gap-3 lg:grid-cols-2">
              <Quotes title="Best thing about working here this year" items={data.company.best} min={data.minForText} />
              <Quotes title="One thing the company should change in 2027" items={data.company.change} min={data.minForText} />
            </div>
          </section>

          {data.people.map((p) => (
            <section key={p.key} className="mt-8">
              <h2 className="mb-3 text-lg font-semibold text-gray-900">
                {p.name} <span className="font-normal text-gray-500">· rated by {p.ratedBy}</span>
              </h2>
              <div className="grid gap-3 sm:grid-cols-3">
                <Stat
                  label="Worked with them"
                  value={`${p.frequency.daily + p.frequency.weekly + p.frequency.rarely}`}
                  sub={`Daily ${p.frequency.daily} · Weekly ${p.frequency.weekly} · Rarely ${p.frequency.rarely} · Never ${p.frequency.never}`}
                />
                <Stat label="Supportive (1–5)" value={fmt(p.supportive.average)} dist={p.supportive.distribution} color="#0B7A3E" />
                <Stat label="Reliable (1–5)" value={fmt(p.reliable.average)} dist={p.reliable.distribution} color="#5F3DC4" />
              </div>
              <div className="mt-3 grid gap-3 lg:grid-cols-2">
                <Quotes title={`Best thing about working with ${p.name}`} items={p.best} min={data.minForText} />
                <Quotes title={`One thing ${p.name} could do better`} items={p.better} min={data.minForText} />
              </div>
            </section>
          ))}
        </>
      )}
    </div>
  );
}
