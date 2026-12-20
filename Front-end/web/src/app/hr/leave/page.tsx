import LeaveInbox from '@/components/hr/LeaveInbox';
import OnDutyInbox from '@/components/hr/OnDutyInbox';
import { CompOffBalances } from '@/components/hr/CompOffPanel';

export default function HrLeavePage() {
  return (
    <>
      <LeaveInbox />
      <OnDutyInbox />
      <CompOffBalances />
    </>
  );
}
