'use client';

import { Flame } from 'lucide-react';
import SoupOverview from '@/components/hotSoup/SoupOverview';

/**
 * Admin hot soup: oversight only. Admin is never a holder (owner rule,
 * 2026-12-03), so there is no "mine" tab — just who holds what, how hot, how
 * late and why, with the Unassigned items first to give to someone.
 */
export default function AdminHotSoupPage() {
  return (
    <div className="max-w-7xl space-y-5">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-gray-900"><Flame aria-hidden className="h-6 w-6 text-orange-500" /> Hot soup</h1>
        <p className="text-sm text-gray-500">
          Who is holding what, and why. The longer an item is held, the hotter it gets — cool, warm, hot (past its time), burning (twice its time). Office hours only.
        </p>
      </div>
      <SoupOverview />
    </div>
  );
}
