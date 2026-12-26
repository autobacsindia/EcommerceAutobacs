/** What the app says about a work-from-home day: while it waits, once answered, and after it is worked. */
import type { OnDutyRequest } from '../src/api/types';
import { OFFLINE_MESSAGE } from '../src/api/http';
import { approvalsTab, NO_CAPS } from '../src/lib/approvals';
import { dayChip } from '../src/lib/labels';
import { latestRequest, waitingFor } from '../src/lib/onDutyForm';

const req = (over: Partial<OnDutyRequest> = {}): OnDutyRequest => ({
  id: 'r1', kind: 'work_from_home', from: '2026-12-25', to: '2026-12-25', session: 'full', dayCount: 1, place: '', reason: 'Quotations',
  status: 'pending_head', createdAt: '2026-12-25T04:00:00Z', ...over,
});

describe('a request that waits for an answer', () => {
  test('Today finds it for every day it covers, at both steps', () => {
    expect(waitingFor([req()], '2026-12-25')?.id).toBe('r1');
    const long = [req({ from: '2026-12-24', to: '2026-12-28', status: 'pending_hr' })];
    for (const d of ['2026-12-24', '2026-12-26', '2026-12-28']) expect(waitingFor(long, d)?.id).toBe('r1');
    for (const d of ['2026-12-23', '2026-12-29']) expect(waitingFor(long, d)).toBeNull();
  });
  test('answered, cancelled or no requests: nothing is waiting', () => {
    expect(waitingFor([], '2026-12-25')).toBeNull();
    for (const status of ['approved', 'rejected', 'cancelled'] as const) expect(waitingFor([req({ status })], '2026-12-25')).toBeNull();
  });
  test('work from home comes before an on-duty half on the same day', () => {
    const both = [req({ id: 'duty', kind: 'on_duty', session: 'first_half' }), req({ id: 'home', session: 'second_half' })];
    expect(waitingFor(both, '2026-12-25')?.id).toBe('home');
    expect(waitingFor([both[0]], '2026-12-25')?.id).toBe('duty');
  });
  test('the card after sending follows the refreshed list, so an approval shows', () => {
    const sent = req();
    expect(latestRequest(sent, []).status).toBe('pending_head');
    expect(latestRequest(sent, [req({ id: 'other', status: 'rejected' }), req({ status: 'approved' })]).status).toBe('approved');
  });
});

describe('a day worked from home says so', () => {
  const day = (over: object) => dayChip({ status: 'present', workFromHome: 'full', isLate: false, lateMinutes: 0, needsReview: false, firstIn: 'x', lastOut: 'y', ...over } as Parameters<typeof dayChip>[0]).label;
  test('on time, late and half day', () => {
    expect(day({})).toBe('On time · home');
    expect(day({ isLate: true, lateMinutes: 20 })).toMatch(/^Late .*· home$/);
    expect(day({ status: 'half_day' })).toBe('Half day · home');
  });
  test('an office day and an absent day stay as they were', () => {
    expect(day({ workFromHome: null })).toBe('On time');
    expect(day({ workFromHome: null, status: 'half_day' })).toBe('Half day');
    expect(day({ status: 'absent' })).toBe('Absent');
  });
});

test('no internet: never promises that the phone will send it later', () => {
  expect(OFFLINE_MESSAGE).toMatch(/No internet/);
  expect(OFFLINE_MESSAGE).not.toMatch(/phone will try/i);
});

test('Approvals can be opened from a notification before the server has said who may approve', () => {
  const head = { ...NO_CAPS, canApprove: { leave: true, fixDay: false, overtime: false } };
  expect(approvalsTab(NO_CAPS, false)).toBe('waiting');
  expect(approvalsTab(head, true)).toBe('shown');
  expect(approvalsTab(NO_CAPS, true)).toBe('closed');
});
