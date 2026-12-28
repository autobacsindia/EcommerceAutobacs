'use client';

import Link from 'next/link';
import { Trophy } from 'lucide-react';
import { useMyIncentives } from '@/hooks/queries/useIncentives';
import { currentMonthIST, points } from '@/lib/incentives';
import LevelBadge from './LevelBadge';

/**
 * GTM: my level this month, in the bar at the top of every panel page (owner, 2026-12-28).
 * Below the first level it says how far away that is. Opens My Roav Points. Says nothing
 * while loading or when the figures cannot be read: never a wrong level.
 */
export default function MyLevelLink() {
  const { data } = useMyIncentives(currentMonthIST());
  if (!data) return null;
  const { slab, next } = data;
  if (!slab && !next) return null;
  const toGo = next ? `${points(next.pointsToGo)} points to ${next.name}` : 'Top level reached';
  const title = slab ? `Your level: ${slab}. ${toGo}.` : `${toGo}, the first level.`;
  return (
    <Link href="/team/roav-points" aria-label={title} title={title}
      className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full border border-gray-300 px-2.5 text-xs font-semibold text-gray-800 transition-colors hover:border-blue-600">
      <Trophy className="h-4 w-4 text-amber-600" aria-hidden="true" />
      {slab ? <LevelBadge level={slab} /> : <span>{points(next!.pointsToGo)}<span className="hidden sm:inline"> points</span> to {next!.name}</span>}
    </Link>
  );
}
