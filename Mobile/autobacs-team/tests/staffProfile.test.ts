import { clockMode, dateWithYear, profileSections } from '../src/staff/profile';
import type { Employee } from '../src/api/types';

const person = (x: Partial<Employee> = {}): Employee => ({ id: 'e1', employeeCode: 'EMP-0001', status: 'active', name: 'A', designation: '', team: 'sales', joinDate: '2024-04-01', ...x });
const value = (e: Employee, label: string, shifts = [{ id: 's1', name: 'Showroom', start: '10:00', end: '19:00', active: false }], sites = [{ id: 'w1', name: 'Kochi', active: true }]) =>
  profileSections(e, shifts, sites).flatMap((s) => s.rows).find(([l]) => l === label)?.[1];

describe('the profile HR reads', () => {
  test('gaps are empty, so the screen can say "Not added"', () => {
    expect(value(person(), 'Blood group')).toBe('');
    expect(value(person(), 'PAN')).toBe('');
    expect(value(person(), 'Emergency contact')).toBe('');
  });
  test('who they report to, also when that login is gone', () => {
    expect(value(person(), 'Reports to')).toBe('Their team head');
    expect(value(person({ manager: 'u2', managerName: 'Meera' }), 'Reports to')).toBe('Meera');
    expect(value(person({ manager: 'u2', managerName: '' }), 'Reports to')).toBe('Someone who has left');
  });
  test('shift and sites by name, a switched-off shift too', () => {
    expect(value(person(), 'Shift')).toBe('The usual shift');
    expect(value(person({ shift: 's1' }), 'Shift')).toMatch(/^Showroom/);
    expect(value(person({ shift: 'gone' }), 'Shift')).toBe('Set');
    expect(value(person({ workSites: ['w1'] }), 'Work sites')).toBe('Kochi');
    expect(value(person({ workSites: ['x', 'y'] }), 'Work sites')).toBe('2 set');
    expect(value(person(), 'Work sites')).toBe('Any active site');
  });
  test('identity and bank numbers never show more than the last four', () => {
    const e = person({ panLast4: 'ABCDE1234F', aadhaarLast4: '9012', bank: { holderName: 'A', accountLast4: '1234567890', ifsc: '', hasUpi: true } });
    expect(value(e, 'PAN')).toBe('•••• 234F');
    expect(value(e, 'Bank account')).toBe('•••• 7890');
    expect(value(e, 'UPI')).toBe('On file');
  });
  test('recorded by HR wins over "anywhere"; dates carry their year', () => {
    expect(clockMode({ manualAttendance: true, anywhereAllowed: true })).toBe('hr');
    expect(clockMode({ anywhereAllowed: true })).toBe('anywhere');
    expect(dateWithYear('1994-05-03')).toMatch(/1994/);
    expect(dateWithYear('nonsense')).toBe('');
  });
});
