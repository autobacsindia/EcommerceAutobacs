'use client';

import { useState } from 'react';
import RoavPointsMonth from '@/components/incentives/RoavPointsMonth';
import RoavPointsEntries from '@/components/incentives/RoavPointsEntries';
import IncentiveRulesForm from './IncentiveRulesForm';
import OrderFlagBox from './OrderFlagBox';

/**
 * Roav Points — month close (lock → review → approve → CSV for payroll), the
 * statement behind each person, the rules, and the per-order special-sourcing
 * flag. Every number on this screen comes from the server. The month and
 * all-entries views are shared with the Accounts team's read-only page.
 */
export default function AdminIncentivesPage() {
  const [tab, setTab] = useState<'month' | 'entries' | 'rules' | 'order'>('month');
  return (
    <div className="max-w-6xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Roav Points</h1>
        <p className="text-sm text-gray-500">Sales incentives: points from verified-paid orders, monthly slabs and payout.</p>
      </div>
      <div className="flex gap-2 border-b border-gray-200" role="tablist">
        {([['month', 'Month & statements'], ['entries', 'All entries'], ['rules', 'Rules'], ['order', 'Order flag']] as const).map(([k, label]) => (
          <button
            key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${tab === k ? 'border-blue-600 text-blue-700' : 'border-transparent text-gray-500 hover:text-gray-800'}`}
          >{label}</button>
        ))}
      </div>
      {tab === 'month' && <RoavPointsMonth />}
      {tab === 'entries' && <RoavPointsEntries />}
      {tab === 'rules' && <IncentiveRulesForm />}
      {tab === 'order' && <OrderFlagBox />}
    </div>
  );
}
