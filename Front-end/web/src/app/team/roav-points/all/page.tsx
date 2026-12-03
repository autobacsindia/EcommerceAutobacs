'use client';

import { useState } from 'react';
import RoavPointsMonth from '@/components/incentives/RoavPointsMonth';
import RoavPointsEntries from '@/components/incentives/RoavPointsEntries';

/**
 * Accounts: everyone's Roav Points, READ-ONLY — the same month statements and
 * all-entries list the admin sees, without lock / approve / rules / flags.
 * The API allows admin and the Accounts team only; anyone else gets 403.
 */
export default function AccountsRoavPointsPage() {
  const [tab, setTab] = useState<'entries' | 'month'>('entries');
  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Roav Points</h1>
        <p className="text-sm text-gray-500">Everyone&apos;s points: each entry, its order, the amount and the totals. View only — the admin locks and approves months.</p>
      </div>
      <div className="flex gap-2 border-b border-gray-200" role="tablist">
        {([['entries', 'All entries'], ['month', 'Month & people']] as const).map(([k, label]) => (
          <button
            key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${tab === k ? 'border-blue-600 text-blue-700' : 'border-transparent text-gray-500 hover:text-gray-800'}`}
          >{label}</button>
        ))}
      </div>
      {tab === 'entries' && <RoavPointsEntries />}
      {tab === 'month' && <RoavPointsMonth readOnly />}
    </div>
  );
}
