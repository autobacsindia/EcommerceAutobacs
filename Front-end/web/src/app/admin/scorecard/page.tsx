'use client';

import RoleScorecard from '@/components/staff/scorecard/RoleScorecard';

/** Every team's week, one card per person. Oversight only: admins have no card of their own. */
export default function AdminScorecardPage() {
  return <RoleScorecard admin />;
}
