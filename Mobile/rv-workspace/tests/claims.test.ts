import { claimPayload, claimProblem, emptyClaim, fuelPreview, kmText } from '../src/lib/claims';
import { expenseFields, teamPaths } from '../src/api/teams';

const o = { maxKm: 500, billRequiredAbove: 500 };
const today = '2026-12-07';
const rest = { amount: 0, details: '', bills: 0, today };

describe('fuel / travel claims', () => {
  test('a fuel claim never carries an amount', () => {
    const c = { ...emptyClaim(today), km: ' 42.5 ', from: ' Warehouse ', to: 'Supplier' };
    expect(claimPayload(c)).toEqual({ type: 'fuel', on: today, km: '42.5', from: 'Warehouse', to: 'Supplier' });
    const fields = expenseFields({ category: 'reimbursement', description: '', payee: { name: 'Me', method: '' }, amount: '999', reimbursement: claimPayload(c), clientId: 'cid-1' });
    expect(fields.find(([k]) => k === 'amount')).toBeUndefined();
    expect(fields).toContainEqual(['reimbursement', JSON.stringify({ type: 'fuel', on: today, km: '42.5', from: 'Warehouse', to: 'Supplier' })]);
    expect(fields).toContainEqual(['category', 'reimbursement']);
    expect(fields).toContainEqual(['clientId', 'cid-1']);
  });
  test('food / transport / others send the typed amount and no km', () => {
    const c = { ...emptyClaim(today), type: 'food' as const, km: '12' };
    expect(claimPayload(c)).toEqual({ type: 'food', on: today, from: '', to: '' });
    const fields = expenseFields({ category: 'reimbursement', description: 'Lunch', payee: { name: 'Me', method: 'upi', upiId: ' me@upi ' }, amount: ' 250 ', reimbursement: claimPayload(c), clientId: 'cid-2' });
    expect(fields).toContainEqual(['amount', '250']);
    expect(fields).toContainEqual(['payee', JSON.stringify({ name: 'Me', method: 'upi', upiId: 'me@upi', phone: '' })]);
  });
  test('an ordinary expense is unchanged', () => {
    const fields = expenseFields({ category: 'courier', description: 'x', payee: { name: 'A', method: '' }, amount: '100', clientId: 'c' });
    expect(fields.map(([k]) => k)).toEqual(['currency', 'amount', 'description', 'clientId', 'payee', 'category']);
  });
  test('the admin names the team; staff send none', () => {
    // The server answers 400 "Choose the team the expense is for." to an admin
    // who sends no team, on both the options read and the send.
    const base = { category: 'courier', description: 'x', payee: { name: 'A', method: '' as const }, amount: '100', clientId: 'c' };
    expect(expenseFields({ ...base, team: 'operations' })).toContainEqual(['team', 'operations']);
    expect(expenseFields(base).find(([k]) => k === 'team')).toBeUndefined();
    expect(expenseFields({ ...base, team: '' }).find(([k]) => k === 'team')).toBeUndefined();
    expect(teamPaths.expenseOptions('accounts')).toBe('/payment-requests/expense-options?team=accounts');
    expect(teamPaths.expenseOptions()).toBe('/payment-requests/expense-options');
    expect(teamPaths.expenseOptions('')).toBe('/payment-requests/expense-options');
  });
  test('problems: date, km, limit', () => {
    expect(claimProblem({ ...emptyClaim(today), on: '' }, o, rest)).toMatch(/date/);
    expect(claimProblem({ ...emptyClaim(today), on: '2026-12-08', km: '5' }, o, rest)).toMatch(/future/);
    expect(claimProblem(emptyClaim(today), o, rest)).toMatch(/kilometres/);
    expect(claimProblem({ ...emptyClaim(today), km: '-3' }, o, rest)).toMatch(/kilometres/);
    expect(claimProblem({ ...emptyClaim(today), km: 'abc' }, o, rest)).toMatch(/kilometres/);
    expect(claimProblem({ ...emptyClaim(today), km: '501' }, o, rest)).toMatch(/more than 500 km/);
    expect(claimProblem({ ...emptyClaim(today), km: '500' }, o, rest)).toBe('');
  });
  test('problems: amount, details for Others, bill above the limit', () => {
    const food = { ...emptyClaim(today), type: 'food' as const };
    expect(claimProblem(food, o, rest)).toMatch(/amount/);
    expect(claimProblem(food, o, { ...rest, amount: 500 })).toBe('');
    expect(claimProblem(food, o, { ...rest, amount: 501 })).toMatch(/Attach the bill/);
    expect(claimProblem(food, o, { ...rest, amount: 501, bills: 1 })).toBe('');
    expect(claimProblem({ ...food, type: 'other' }, o, { ...rest, amount: 100, details: 'ab' })).toMatch(/Others/);
    expect(claimProblem({ ...food, type: 'other' }, o, { ...rest, amount: 100, details: 'Parking' })).toBe('');
  });
  test('the preview is worked out in paise, like the server', () => {
    expect(fuelPreview(42, 15)).toBe(630);
    expect(fuelPreview(10.5, 4.55)).toBe(47.78);
    expect(fuelPreview(0, 15)).toBe(0);
    expect(fuelPreview(NaN, 15)).toBe(0);
    expect(kmText(42.456)).toBe('42.46');
  });
});
