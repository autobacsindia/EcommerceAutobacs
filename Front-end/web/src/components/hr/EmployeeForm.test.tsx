/** Employee details: every field HR holds can be filled in; only what changed is sent; secret numbers are never wiped. */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { Employee } from '@/lib/hr/types';
import EmployeeForm from './EmployeeForm';
import { EmployeeProfileCards } from './EmployeeDetail';
import { wrap } from './testUtils';

jest.mock('@/lib/hr/api', () => ({
  hrApi: {
    listShifts: async () => ({ items: [{ id: 'S1', name: 'Early', start: '08:00', end: '16:00', active: true }], nextCursor: null }),
    listSites: async () => ({ items: [{ id: 'W1', name: 'Kochi shop', active: true }, { id: 'W2', name: 'Old shop', active: false }], nextCursor: null }),
    searchLogins: async () => ({ items: [{ id: 'U9', name: 'Meera', email: 'm@autobacs.test', username: '', role: 'staff', team: 'sales', active: true, linkedTo: { id: 'E9', name: 'Meera', employeeCode: 'EMP-0009' } }] }),
  },
}));

const employee = {
  id: 'E1', user: 'U1', employeeCode: 'EMP-0001', status: 'active', name: 'Alice', designation: 'Sales', team: 'sales', joinDate: '2026-01-05', phone: '9876543210',
  workEmail: 'a@autobacs.test', personalEmail: '', manager: null, employmentType: 'full_time', exitDate: null, dob: null, gender: '', address: '',
  emergencyContact: { name: '', relation: '', phone: '' }, shift: null, workSites: [], anywhereAllowed: false, manualAttendance: false,
  panLast4: '234F', aadhaarLast4: '', uan: '', esicNumber: '', taxRegime: 'new', bank: { holderName: '', accountLast4: '9012', ifsc: 'HDFC0001234', hasUpi: true },
  onboarding: [], rev: 3, createdAt: '', updatedAt: '',
} as Employee;

const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

it('sends only the changed details, never the untouched PAN, account or UPI', async () => {
  const onSubmit = jest.fn().mockResolvedValue({});
  wrap(<EmployeeForm employee={employee} submitLabel="Save changes" onSubmit={onSubmit} />);
  await screen.findByLabelText('Kochi shop');
  // A site that is switched off is not offered.
  expect(screen.queryByLabelText('Old shop')).toBeNull();
  type('Blood group', 'O+');
  type('Marital status', 'married');
  type('Current address', ' Flat 2, Kochi ');
  type('Contact name', 'Thomas');
  type('Contact phone', '9876500000');
  type('Shift', 'S1');
  type(/how they clock in/i, 'hr');
  fireEvent.click(screen.getByLabelText('Kochi shop'));
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({
    bloodGroup: 'O+', maritalStatus: 'married', address: 'Flat 2, Kochi', emergencyContact: { name: 'Thomas', relation: '', phone: '9876500000' },
    shift: 'S1', manualAttendance: true, anywhereAllowed: false, workSites: ['W1'],
  }));
});

it('a manager who already has a profile can be chosen', async () => {
  const onSubmit = jest.fn().mockResolvedValue({});
  wrap(<EmployeeForm employee={employee} submitLabel="Save changes" onSubmit={onSubmit} />);
  fireEvent.click(screen.getByRole('button', { name: 'Choose manager' }));
  fireEvent.click(await screen.findByRole('button', { name: /Meera/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(onSubmit).toHaveBeenCalledWith({ manager: 'U9' }));
});

it('says so when nothing changed', async () => {
  const onSubmit = jest.fn();
  wrap(<EmployeeForm employee={employee} submitLabel="Save changes" onSubmit={onSubmit} />);
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/nothing has changed/i);
  expect(onSubmit).not.toHaveBeenCalled();
});

it('the page shows every detail, with gaps marked, also from an older server', async () => {
  wrap(<EmployeeProfileCards e={{ ...employee, shift: 'S1', workSites: ['W1'], manager: 'U9', managerName: 'Meera' }} />);
  expect(await screen.findByText('Early (08:00–16:00)')).toBeTruthy();
  expect(screen.getByText('Kochi shop')).toBeTruthy();
  expect(screen.getByText('Meera')).toBeTruthy();
  expect(screen.getByText('•••• 9012')).toBeTruthy();
  expect(screen.getByText('5 January 2026')).toBeTruthy();
  expect(screen.getAllByText('Not added').length).toBeGreaterThan(8);
});
