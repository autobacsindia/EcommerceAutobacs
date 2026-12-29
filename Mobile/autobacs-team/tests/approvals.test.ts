import { ApiError } from '../src/api/http';
import { canApproveAnything, certificateState, conflictText, waitingBadge, decisionError, NO_CAPS, reviewReasonText, visibleSections } from '../src/lib/approvals';
import { pushTarget } from '../src/push/routes';
import { toPayslip, toPayslipPage } from '../src/api/hr';

const caps = (leave: boolean, fixDay: boolean, isHr = false) => ({ canApprove: { leave, fixDay }, canSeeToday: false, isHr, isHead: false });

describe('approvals', () => {
  test('the tab shows only when the server allows something', () => {
    expect(canApproveAnything(NO_CAPS)).toBe(false);
    expect(canApproveAnything(undefined)).toBe(false);
    expect(canApproveAnything(caps(true, false))).toBe(true);
  });
  test('sections follow the server, in a fixed order', () => {
    expect(visibleSections(caps(true, false))).toEqual(['leave']);
    expect(visibleSections(caps(true, true))).toEqual(['leave', 'fixDay']);
    // A server that still answers `overtime: true` adds nothing: overtime is gone.
    const older = { ...caps(true, false), canApprove: { leave: true, fixDay: false, overtime: true } };
    expect(visibleSections(older)).toEqual(['leave']);
    expect(visibleSections(NO_CAPS)).toEqual([]);
  });
  test('face-check queue: HR only (the server route is HR/admin only), last in the row', () => {
    expect(visibleSections(caps(true, true, true))).toEqual(['leave', 'fixDay', 'facePunch']);
    // A team head approves leave but never sees held clock-ins.
    expect(visibleSections(caps(true, false, false))).not.toContain('facePunch');
    // HR with nothing else switched on still gets the tab, for the queue.
    expect(canApproveAnything(caps(false, false, true))).toBe(true);
  });
  test('why a clock-in was held, in plain words', () => {
    expect(reviewReasonText(['face'])).toBe('Face did not match');
    expect(reviewReasonText(['face', 'impossible_jump'])).toBe('Face did not match · Location jumped too far');
    expect(reviewReasonText(['offline_late'])).toBe('Sent late from offline');
    expect(reviewReasonText(['something_new', 'other_new'])).toBe('Needs a look');
    expect(reviewReasonText([])).toBe('Needs a look');
  });
  test('a rejection needs a reason; an approval does not', () => {
    expect(decisionError('rejected', '  ')).toMatch(/reason/);
    expect(decisionError('rejected', 'busy week')).toBeNull();
    expect(decisionError('approved', '')).toBeNull();
  });
});

describe('notification taps', () => {
  test('only known screens open; anything else is ignored', () => {
    expect(pushTarget({ path: '/payslips' })).toBe('/payslips');
    expect(pushTarget({ path: '/leave' })).toBe('/leave');
    expect(pushTarget({ path: 'https://evil.example' })).toBeNull();
    expect(pushTarget({ path: '/face/check' })).toBeNull();
    expect(pushTarget(null)).toBeNull();
    expect(pushTarget({})).toBeNull();
  });
});

describe('payslip mapping (payroll shape)', () => {
  test('splits lines by kind, uses calc as the note, drops employer lines', () => {
    const slip = toPayslip({
      id: 'p1', number: 'PS-2026-10-AB1', month: '2026-10', kind: 'monthly',
      grossPaise: 300000, deductionsPaise: 50000, netPaise: 250000, releasedAt: '2026-11-05T09:00:00Z',
      attendance: { daysInMonth: 31, paidDays: 30.5, marks: 4 },
      lines: [
        { code: 'BASIC', label: 'Basic', kind: 'earning', amountPaise: 300000 },
        { code: 'LOP', label: 'Late/early marks', kind: 'deduction', amountPaise: 50000, calc: 'Late/early marks: 4 → ½ day LOP' },
        { code: 'EPF_ER', label: 'Employer PF', kind: 'employer', amountPaise: 36000 },
      ],
    });
    expect(slip.earnings).toEqual([{ label: 'Basic', amountPaise: 300000 }]);
    expect(slip.deductions).toEqual([{ label: 'Late/early marks', amountPaise: 50000, note: 'Late/early marks: 4 → ½ day LOP' }]);
    expect(slip.attendance.paidDays).toBe(30.5);
  });
  test('list rows keep only summary fields; unknown kind reads as monthly', () => {
    const page = toPayslipPage({ items: [{ id: 'p1', number: 'n', month: '2026-10', kind: 'x' as never, grossPaise: 1, deductionsPaise: 0, netPaise: 1 }], nextCursor: null });
    expect(page.items[0]).toEqual({ id: 'p1', number: 'n', month: '2026-10', kind: 'monthly', grossPaise: 1, deductionsPaise: 0, netPaise: 1 });
  });
});

describe('conflictText', () => {
  test('a team clash keeps the server reason (it used to say "someone else decided")', () => {
    const e = new ApiError('Not approved: Ravi is also off. Sent to management.', 409, 'TEAM_CLASH');
    expect(conflictText(e)).toMatch(/^Not approved: Ravi is also off/);
  });
  test('overlapping approved leave keeps the server reason', () => {
    expect(conflictText(new ApiError('These dates overlap approved leave LV-0009', 409))).toMatch(/overlap approved leave LV-0009/);
  });
  test('a plain race (stale rev, gone) is "someone else decided"', () => {
    expect(conflictText(new ApiError('This request changed', 409))).toMatch(/Someone else already decided/);
    expect(conflictText(new ApiError('Not found', 404))).toMatch(/Someone else already decided/);
  });
  test('other errors keep their message', () => {
    expect(conflictText(new ApiError('Our server had a problem.', 500))).toBe('Our server had a problem.');
  });
});

describe('medical certificate on a leave request', () => {
  test('added, still missing, or not needed', () => {
    const certificate = { documentId: 'd1', fileName: 'c.pdf', mimeType: 'application/pdf', at: '2026-12-15T04:00:00Z' };
    expect(certificateState({ certificate, documentRequired: true })).toBe('added');
    // Sent although nobody asked for one: still worth opening.
    expect(certificateState({ certificate, documentRequired: false })).toBe('added');
    expect(certificateState({ certificate: null, documentRequired: true })).toBe('missing');
    expect(certificateState({})).toBe('none');
  });
  test('an approval refused for a missing certificate says why', () => {
    const e = new ApiError('A medical certificate is needed before this can be approved.', 409);
    expect(conflictText(e)).toMatch(/^A medical certificate is needed/);
  });
});

describe('number on the Approve tab', () => {
  const list = (n: number, nextCursor: string | null = null) => ({ items: Array.from({ length: n }), nextCursor });
  test('leave and home requests together; nothing waiting shows nothing', () => {
    expect(waitingBadge([list(2), list(1)])).toBe('3');
    expect(waitingBadge([list(0), list(0)])).toBeUndefined();
  });
  test('more pages behind it is "+", not a wrong exact number', () => {
    expect(waitingBadge([list(50, 'next'), list(1)])).toBe('51+');
  });
});
