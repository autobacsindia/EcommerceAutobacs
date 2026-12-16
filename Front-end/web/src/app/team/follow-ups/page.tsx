import { Suspense } from 'react';
import FollowUpsPage from '@/components/staff/followups/FollowUpsPage';

/** GTM: every lead source in one place, a tab each (owner 2026-12-16). */
export default function Page() {
  return (
    <div className="max-w-5xl">
      <h1 className="text-2xl font-bold text-gray-900">Follow-ups</h1>
      <p className="mb-6 text-sm text-gray-500">Every lead to follow up, one tab per source.</p>
      <Suspense fallback={null}>
        <FollowUpsPage />
      </Suspense>
    </div>
  );
}
