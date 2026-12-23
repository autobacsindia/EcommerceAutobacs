/** Add employee: picking an existing staff login fills the name and sends that login; a new hire sends none. */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { StaffLogin } from '@/lib/hr/types';
import NewEmployee from './NewEmployee';
import { wrap } from './testUtils';

const push = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
const searchLogins = jest.fn();
const createEmployee = jest.fn();
jest.mock('@/lib/hr/api', () => ({
  hrApi: {
    listShifts: async () => ({ items: [], nextCursor: null }),
    listSites: async () => ({ items: [], nextCursor: null }),
    searchLogins: (...a: unknown[]) => searchLogins(...a),
    createEmployee: (...a: unknown[]) => createEmployee(...a),
  },
}));

const vys: StaffLogin = { id: 'U1', name: 'Vyshnav K', email: 'vys@autobacs.test', username: '', role: 'staff', team: 'sales', active: true, linkedTo: null };
const ravi: StaffLogin = { id: 'U2', name: 'Ravi', email: '', username: 'ravi', role: 'staff', team: 'sales', active: true, linkedTo: { id: 'E9', name: 'Ravi', employeeCode: 'EMP-0009' } };

beforeEach(() => {
  push.mockReset(); searchLogins.mockReset(); createEmployee.mockReset();
  createEmployee.mockResolvedValue({ employee: { id: 'E1' } });
});

it('picking a staff login fills the name and links that login on create', async () => {
  searchLogins.mockResolvedValue({ items: [vys, ravi] });
  wrap(<NewEmployee />);
  fireEvent.click(screen.getByRole('button', { name: 'Choose from staff' }));
  // Someone who already has a profile cannot be added twice.
  expect(((await screen.findByRole('button', { name: /Used by Ravi/ })) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /Vyshnav K/ }));

  expect(await screen.findByText(/will use this login in the app/)).toBeTruthy();
  expect((screen.getByDisplayValue('Vyshnav K') as HTMLInputElement)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Add employee' }));
  await waitFor(() => expect(createEmployee).toHaveBeenCalledWith(expect.objectContaining({ name: 'Vyshnav K', user: 'U1' })));
  expect(push).toHaveBeenCalledWith('/hr/employees/E1');
});

it('a brand-new hire is added without a login', async () => {
  wrap(<NewEmployee />);
  fireEvent.change(screen.getAllByRole('textbox')[0], { target: { value: 'New Person' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add employee' }));
  await waitFor(() => expect(createEmployee).toHaveBeenCalled());
  expect(createEmployee.mock.calls[0][0]).not.toHaveProperty('user');
});
