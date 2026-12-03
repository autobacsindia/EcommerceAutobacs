'use client';

import { Suspense } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Flame } from 'lucide-react';
import MySoup from './MySoup';
import HeatBoard from './HeatBoard';

/**
 * "Hot soup": waiting work is soup — pass it on quickly; the longer it is held,
 * the hotter it gets. Two views on one page:
 *   mine   what I hold (everyone) — where the 5:30 pm summary lands
 *   board  every team (admin) / my team (a team head)
 * `?view=` keeps the tab in the link, so the summary pop-up opens the right one.
 */
function Inner({ admin, canBoard }: { admin: boolean; canBoard: boolean }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const view = canBoard && params.get('view') !== 'mine' ? (params.get('view') === 'board' || admin ? 'board' : 'mine') : 'mine';
  const go = (v: 'mine' | 'board') => router.replace(`${pathname}?view=${v}`, { scroll: false });
  const tab = (active: boolean) => `rounded-lg px-3 py-1.5 text-sm font-semibold ${active ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-100'}`;
  return (
    <div className="max-w-7xl space-y-5">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900"><Flame aria-hidden className="h-6 w-6 text-orange-500" /> Hot soup</h1>
        <p className="text-sm text-gray-500">
          Every piece of waiting work is hot soup: pass it on quickly. The longer it is held, the hotter it gets — cool, warm, hot (past its time), burning (twice its time). Office hours only.
        </p>
      </div>
      {canBoard && (
        <div role="tablist" className="flex gap-2">
          <button type="button" role="tab" aria-selected={view === 'board'} className={tab(view === 'board')} onClick={() => go('board')}>{admin ? 'All teams' : 'My team'}</button>
          <button type="button" role="tab" aria-selected={view === 'mine'} className={tab(view === 'mine')} onClick={() => go('mine')}>Mine</button>
        </div>
      )}
      {view === 'board' ? <HeatBoard admin={admin} /> : <MySoup admin={admin} />}
    </div>
  );
}

export default function HotSoupPage(props: { admin: boolean; canBoard: boolean }) {
  return <Suspense fallback={null}><Inner {...props} /></Suspense>;
}
