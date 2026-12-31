import LeaveInbox from '@/components/hr/LeaveInbox';
import OnDutyInbox from '@/components/hr/OnDutyInbox';
import EarlyLeaveInbox from '@/components/hr/EarlyLeave';
import { CompOffBalances } from '@/components/hr/CompOffPanel';

export default function HrLeavePage() {
  return (
    <>
      <LeaveInbox />
      <EarlyLeaveInbox />
      <OnDutyInbox />
      <CompOffBalances />
    </>
  );
}
