import { parseQuickAdd } from '../src/lib/quickAdd';

// 2026-12-03 is a Thursday.
const T = '2026-12-03';
const p = (s: string) => parseQuickAdd(s, T);

describe('parseQuickAdd', () => {
  test('plain text is all title', () => {
    expect(p('Call Arjun about the roof rack')).toEqual({ title: 'Call Arjun about the roof rack', dueOn: null, dueTime: null, priority: null });
  });
  test('today / tomorrow / day after tomorrow', () => {
    expect(p('Ship parcel today')).toMatchObject({ title: 'Ship parcel', dueOn: T });
    expect(p('Ship parcel tmrw')).toMatchObject({ title: 'Ship parcel', dueOn: '2026-12-04' });
    expect(p('Ship parcel day after tomorrow')).toMatchObject({ title: 'Ship parcel', dueOn: '2026-12-05' });
  });
  test('weekdays: the next one (today counts), "next" is a week later', () => {
    expect(p('Stock count fri').dueOn).toBe('2026-12-04');
    expect(p('Stock count thursday').dueOn).toBe(T);
    expect(p('Stock count mon').dueOn).toBe('2026-12-07');
    expect(p('Stock count next mon').dueOn).toBe('2026-12-14');
    expect(p('Plan next week').dueOn).toBe('2026-12-07');
  });
  test('in N days / weeks, and calendar dates (past → next year)', () => {
    expect(p('Renew in 3 days').dueOn).toBe('2026-12-06');
    expect(p('Renew in 2 weeks').dueOn).toBe('2026-12-17');
    expect(p('Visit 25 dec').dueOn).toBe('2026-12-25');
    expect(p('Visit jan 5th').dueOn).toBe('2027-01-05');
    expect(p('Visit 1 dec').dueOn).toBe('2027-12-01');
    expect(p('Visit 10/12').dueOn).toBe('2026-12-10');
    expect(p('Visit 31/2').dueOn).toBeNull();
  });
  test('times; a time alone means today', () => {
    expect(p('Call tomorrow 5pm')).toMatchObject({ title: 'Call', dueOn: '2026-12-04', dueTime: '17:00' });
    expect(p('Call at 10:30 am')).toMatchObject({ title: 'Call', dueOn: T, dueTime: '10:30' });
    expect(p('Call 17:45 fri')).toMatchObject({ dueOn: '2026-12-04', dueTime: '17:45' });
    expect(p('Call at 9')).toMatchObject({ dueTime: '09:00' });
    expect(p('Call at 4')).toMatchObject({ dueTime: '16:00' });
    expect(p('Call 13pm').dueTime).toBeNull();
  });
  test('priority', () => {
    expect(p('Refund !urgent')).toMatchObject({ title: 'Refund', priority: 'urgent' });
    expect(p('Refund !! today')).toMatchObject({ title: 'Refund', priority: 'urgent', dueOn: T });
    expect(p('Refund !2')).toMatchObject({ priority: 'high' });
    expect(p('Tidy !low')).toMatchObject({ priority: 'low' });
    expect(p('Hello!high').priority).toBeNull();
  });
  test('words inside other words are left alone', () => {
    expect(p('Monitor the satnav install')).toMatchObject({ title: 'Monitor the satnav install', dueOn: null });
    expect(p('Sunday market stall')).toMatchObject({ dueOn: '2026-12-06', title: 'market stall' });
  });
});
