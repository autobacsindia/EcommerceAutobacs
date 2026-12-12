'use client';

import ApprovalsHub from '@/components/approvals/ApprovalsHub';
import WithAddressParams from '@/components/ui/WithAddressParams';

/**
 * Admin: the Approvals tab — every approval in one place (owner, 2026-12-12): orders
 * waiting for approval (bank transfers, ship before payment, B2B checks, discounts),
 * money (payments, extra charges, price corrections, refunds), suppliers, returns, team
 * (leave, overtime, task dates, Google reviews) and website (reels, affiliates). The admin
 * may decide anything, own entries included; the server checks every decision.
 */
export default function AdminApprovalsPage() {
  return (
    <div className="max-w-4xl space-y-4 p-4 md:p-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Approvals</h1>
        <p className="text-sm text-gray-500">
          Everything waiting for a decision. An order waiting for approval joins Orders once it is approved.
        </p>
      </div>
      {/* ?focus=<payment id>: a link from an order page opens that payment. */}
      <WithAddressParams render={(p) => <ApprovalsHub key={p.get('focus') ?? ''} isAdmin focus={p.get('focus')} />} />
    </div>
  );
}
