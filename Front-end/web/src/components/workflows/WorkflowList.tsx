'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Search } from 'lucide-react';
import { searchNav } from '@/components/panel/navSearch';
import { useFeatureFlags } from '@/lib/features/useFeature';
import { TEAM_PANEL_ROUTES, isRouteOff } from '@/lib/features/routeFeatures';
import type { WorkflowIcon } from '@/lib/workflows/types';
import { WORKFLOW_ICONS } from './icons';

/** What the list needs of a guide. The steps stay on the server until one is opened. */
export type WorkflowCard = { id: string; title: string; group: string; icon: WorkflowIcon; page: string; steps: number; keywords: string };

/** The Workflows page: only the names of this person's jobs, grouped, with a search box. */
export default function WorkflowList({ cards, base, roleLabel }: { cards: WorkflowCard[]; base: string; roleLabel: string }) {
  const [query, setQuery] = useState('');
  const flags = useFeatureFlags('team-panel');
  // A guide to a page that is switched off would lead nowhere.
  const items = useMemo(
    () => cards.filter((c) => !isRouteOff(TEAM_PANEL_ROUTES, c.page, flags)).map((c) => ({ ...c, href: `${base}/${c.id}`, label: c.title })),
    [cards, base, flags],
  );
  const searching = query.trim().length > 0;
  const groups = useMemo(() => {
    if (searching) return [['Found', searchNav([{ items }], query).map((h) => h.item)] as const];
    const by = new Map<string, typeof items>();
    for (const i of items) by.set(i.group, [...(by.get(i.group) ?? []), i]);
    return [...by];
  }, [items, query, searching]);
  const found = groups.reduce((n, [, list]) => n + list.length, 0);

  return (
    <div className="max-w-6xl space-y-7">
      <header>
        <h1 className="text-2xl font-bold text-gray-900">Workflows</h1>
        <p className="mt-1 max-w-2xl text-sm text-gray-600">Pick a job to see how it is done, step by step. These are the jobs for: <b className="font-semibold text-gray-900">{roleLabel}</b>.</p>
        <label className="relative mt-4 block max-w-md">
          <span className="sr-only">Find a job</span>
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" aria-hidden="true" />
          <input
            type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a job, e.g. refund or target"
            className="w-full rounded-xl border border-gray-300 bg-white py-2.5 pl-10 pr-3 text-base text-gray-900 placeholder:text-gray-500 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-200 sm:text-sm"
          />
        </label>
        <p role="status" className={searching && !found ? 'mt-4 text-sm text-gray-700' : 'sr-only'}>
          {!searching ? '' : found ? `${found} found` : 'No job matches. Try one simple word, like “order” or “leave”.'}
        </p>
      </header>

      {groups.map(([title, list]) => list.length > 0 && (
        <section key={title} aria-label={title}>
          <h2 className="mb-2.5 text-base font-semibold text-gray-800">{title}</h2>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {list.map((c) => {
              const Icon = WORKFLOW_ICONS[c.icon];
              return (
                <li key={c.id}>
                  <Link href={c.href} className="group flex h-full items-center gap-3.5 rounded-2xl border border-gray-200 bg-white p-4 transition-[border-color,box-shadow] hover:border-blue-600 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-100 text-blue-800"><Icon className="h-5 w-5" aria-hidden="true" /></span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold leading-snug text-gray-900">{c.title}</span>
                      <span className="text-[13px] text-gray-600">{c.steps} steps</span>
                    </span>
                    <ArrowRight className="h-4 w-4 shrink-0 text-blue-700 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
