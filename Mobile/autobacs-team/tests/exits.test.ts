/** Someone leaving: checks, routes, and the real card pressed. */
import { createElement } from 'react';
import { render } from './fixtures/render';
import { createExitsApi, type ExitCase } from '../src/api/exits';
import { ApiError, type Http } from '../src/api/http';
import type { Employee } from '../src/api/types';
import { addDays, istDate } from '../src/lib/dates';
import { canComplete, exitInput, moveProblem, notReturned, parseAssets } from '../src/staff/exits';
import { LeavingCard } from '../src/staff/LeavingCard';

const mockApi: Record<string, jest.Mock> = {};
jest.mock('../src/api', () => ({
  exitsApi: new Proxy({}, { get: (_t, k: string) => (...a: unknown[]) => mockApi[k](...a) }),
  errorMessage: (e: Error) => e.message,
}));

const today = istDate();
const person = { id: 'e/1', employeeCode: 'EMP-1', name: 'Asha', designation: 'Buyer', status: 'notice', joinDate: '2024-04-01' } as Employee;
const exit = (patch: Partial<ExitCase> = {}): ExitCase => ({
  id: 'x/1', employee: 'e/1', type: 'resignation', status: 'accepted', open: true, resignedOn: addDays(today, -30), lastDay: today, noticeDays: 30, reason: '',
  assets: [{ label: 'Laptop', returned: false }, { label: 'ID card', returned: true }], rev: 4, ...patch,
});

test('checks', () => {
  const f = { type: 'resignation' as const, resignedOn: '2026-12-01', lastDay: '2026-12-31', reason: ' Moving ', assets: 'Laptop, , ID card\nKeys' };
  expect(exitInput(f)).toEqual({ input: { type: 'resignation', resignedOn: '2026-12-01', lastDay: '2026-12-31', reason: 'Moving', assets: ['Laptop', 'ID card', 'Keys'].map((label) => ({ label, returned: false })) } });
  expect(exitInput({ ...f, lastDay: '' })).toHaveProperty('problem');
  expect(exitInput({ ...f, lastDay: '2026-11-30' })).toHaveProperty('problem');
  expect(parseAssets(Array(40).fill('x').join(','))).toHaveLength(30);
  const x = exit({ resignedOn: '2026-12-01', lastDay: '2026-12-31' });
  expect([moveProblem(x, '2026-12-31', 'why not'), moveProblem(x, '2026-11-01', 'why not'), moveProblem(x, '2027-01-05', 'x'), moveProblem(x, '2027-01-05', 'why not')].map(Boolean)).toEqual([true, true, true, false]);
  expect([canComplete(x, '2026-12-30'), canComplete(x, '2026-12-31')]).toEqual([false, true]);
  expect(notReturned(x.assets)).toEqual(['Laptop']);
});

test('the routes, each change with the version on screen', async () => {
  const calls: unknown[] = [];
  const rec = (m: string) => async (path: string, body?: unknown) => { calls.push([`${m} ${path}`, body]); return { exit: null }; };
  const a = createExitsApi({ get: rec('GET'), post: rec('POST'), patch: rec('PATCH') } as unknown as Http);
  const input = { type: 'resignation' as const, resignedOn: 'a', lastDay: 'b', reason: '', assets: [] };
  await a.forEmployee('e/1'); await a.record('e/1', input); await a.change('x/1', 4, { lastDay: 'c', reason: 'why' }); await a.withdraw('x/1', 4, 'stays'); await a.complete('x/1', 4);
  expect(calls).toEqual([
    ['GET /hr/employees/e%2F1/exit', undefined], ['POST /hr/employees/e%2F1/exit', input], ['PATCH /hr/exits/x%2F1', { lastDay: 'c', reason: 'why', rev: 4 }],
    ['POST /hr/exits/x%2F1/withdraw', { rev: 4, reason: 'stays' }], ['POST /hr/exits/x%2F1/complete', { rev: 4 }],
  ]);
});

describe('on the card', () => {
  const open = (employee: Employee, now: ExitCase | null) => {
    mockApi.forEmployee = jest.fn(async () => now);
    for (const k of ['record', 'change', 'withdraw', 'complete']) mockApi[k] = jest.fn(async () => exit({ rev: 5 }));
    return render(() => createElement(LeavingCard, { employee }));
  };

  test('mark as left: says what happens and what is missing, asks first, sends once', async () => {
    const s = await open(person, exit());
    await s.press('Mark as left');
    expect(s.words()).toContain('Last working day:');
    expect(mockApi.complete).not.toHaveBeenCalled();
    for (const words of ['This cannot be undone', 'can no longer clock in', 'Not handed back yet: Laptop.']) expect(s.words()).toContain(words);
    await s.press('Yes, mark as left', 2);
    expect(mockApi.complete.mock.calls).toEqual([['x/1', 4]]);
  });
  test('not before the last day', async () => {
    const s = await open(person, exit({ lastDay: addDays(today, 1) }));
    expect(s.words()).toContain('You can mark them as left from');
    expect(() => s.target('Mark as left')).toThrow();
  });
  test('refused by the server: its own words, nothing marked', async () => {
    const s = await open(person, exit());
    mockApi.complete.mockRejectedValue(new ApiError('This exit was changed by someone else. Reload and try again.', 409));
    await s.press('Mark as left');
    await s.press('Yes, mark as left');
    expect(s.words()).toContain('changed by someone else');
  });
  test('a tick sends the whole list once, and the next step uses the new version', async () => {
    const s = await open(person, exit());
    mockApi.forEmployee.mockResolvedValue(exit({ rev: 5 }));
    await s.press('Laptop', 2);
    expect(mockApi.change.mock.calls).toEqual([['x/1', 4, { assets: [{ label: 'Laptop', returned: true }, { label: 'ID card', returned: true }] }]]);
    await s.press('They are staying');
    await s.press('Yes, they are staying');
    expect(mockApi.withdraw).not.toHaveBeenCalled();
    await s.type(0, 'Changed their mind');
    await s.press('Yes, they are staying');
    expect(mockApi.withdraw.mock.calls).toEqual([['x/1', 5, 'Changed their mind']]);
  });
  test('recording needs a last day; who has left shows only when', async () => {
    const s = await open({ ...person, status: 'active' }, null);
    await s.press('Record a resignation');
    await s.press('Save');
    expect(mockApi.record).not.toHaveBeenCalled();
    expect(s.words()).toContain('Choose their last working day.');
    const left = await open({ ...person, status: 'exited', exitDate: '2026-12-01' }, exit({ open: false, status: 'settled' }));
    expect(left.words()).toContain('This profile is read-only now.');
    expect(() => left.target('Record a resignation')).toThrow();
  });
});
