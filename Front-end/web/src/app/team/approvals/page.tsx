'use client';

import ApprovalsHub from '@/components/approvals/ApprovalsHub';
import WithAddressParams from '@/components/ui/WithAddressParams';

/**
 * The Approvals tab for staff (Accounts, the Marketing head, team heads): every approval
 * this person may decide, one section per kind. The server decides which kinds show and
 * checks every decision; rejecting needs a reason.
 */
export default function TeamApprovalsPage() {
  return (
    <div className="max-w-4xl space-y-4">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Approvals</h1>
        <p className="text-sm text-gray-500">Everything waiting for your decision. Rejecting needs a reason — the person who asked sees it.</p>
      </div>
      <WithAddressParams render={(p) => <ApprovalsHub key={p.get('focus') ?? ''} focus={p.get('focus')} />} />
    </div>
  );
}
