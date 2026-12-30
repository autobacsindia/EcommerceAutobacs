import { canSetStatus, employeeFields, employeeInput, employeeProblem } from '../src/staff/employeeForm';
import type { Employee } from '../src/api/types';

const before: Employee = {
  id: 'e1', employeeCode: 'EMP-1', status: 'active', name: 'Asha', designation: 'Buyer', team: 'procurement', joinDate: '2024-04-01', rev: 3, phone: '9000000000',
  employmentType: 'full_time', manager: 'u2', managerName: 'Meera', workSites: ['w1'], panLast4: '1234', emergencyContact: { name: 'Ravi', relation: 'Brother', phone: '9' },
};

describe('changing a person', () => {
  test('opening and saving changes nothing, and says so', () => {
    expect(employeeInput(employeeFields(before), before)).toEqual({});
    expect(employeeProblem(employeeFields(before), before)).toBe('Nothing has changed.');
  });
  test('only the changed fields are sent; a cleared date or manager is null', () => {
    const f = { ...employeeFields(before), designation: ' Senior buyer ', joinDate: '', manager: '', managerName: '' };
    expect(employeeInput(f, before)).toEqual({ designation: 'Senior buyer', joinDate: null, manager: null });
  });
  test('how they clock in is two switches; the emergency contact goes whole', () => {
    const f = { ...employeeFields(before), clock: 'hr' as const, emergencyPhone: '8' };
    expect(employeeInput(f, before)).toEqual({ manualAttendance: true, anywhereAllowed: false, emergencyContact: { name: 'Ravi', relation: 'Brother', phone: '8' } });
  });
  test('someone on notice keeps that status whatever the form holds', () => {
    const leaving = { ...before, status: 'on_notice' as Employee['status'] };
    expect(canSetStatus(leaving)).toBe(false);
    expect(employeeInput({ ...employeeFields(leaving), status: 'active' }, leaving)).toEqual({});
  });
  test('ID and bank numbers start empty, show nothing on file, and are sent only when typed', () => {
    const e: Employee = { ...before, aadhaarLast4: '9999', uan: '100000000001', taxRegime: 'old', bank: { holderName: 'Asha', accountLast4: '4321', ifsc: 'HDFC0001234', hasUpi: true } };
    const f = employeeFields(e);
    expect(f).toMatchObject({ pan: '', aadhaar: '', bankAccount: '', upi: '', uan: '100000000001', taxRegime: 'old', bankIfsc: 'HDFC0001234' });
    expect(employeeInput(f, e)).toEqual({});
    expect(employeeInput({ ...f, pan: ' abcde1234f ', aadhaar: '1234 5678 9012', bankAccount: '0011 2233 4455', uan: '' }, e))
      .toEqual({ pan: 'ABCDE1234F', aadhaar: '123456789012', uan: '', bank: { accountNumber: '001122334455' } });
    expect(employeeInput({ ...f, upi: 'asha@bank', bankIfsc: 'icic0000001', taxRegime: 'new' }, e)).toEqual({ taxRegime: 'new', bank: { ifsc: 'ICIC0000001', upi: 'asha@bank' } });
  });
});
test('a new person needs only a name; type and status always go', () => {
  expect(employeeProblem(employeeFields())).toBe('Name is required.');
  const f = { ...employeeFields(), name: 'Kiran' };
  expect(employeeProblem(f)).toBe('');
  expect(employeeInput(f)).toEqual({ name: 'Kiran', employmentType: 'full_time', status: 'onboarding' });
});
