/** App login card: link from search, a login used elsewhere can't be picked, unlink asks first, server errors show. */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { ApiError } from '@/lib/api-types';
import type { Employee, StaffLogin } from '@/lib/hr/types';
import LoginLink from './LoginLink';
import { wrap } from './testUtils';

const searchLogins = jest.fn();
const employeeLogin = jest.fn();
const setEmployeeLogin = jest.fn();
jest.mock('@/lib/hr/api', () => ({
  hrApi: {
    searchLogins: (...a: unknown[]) => searchLogins(...a),
    employeeLogin: (...a: unknown[]) => employeeLogin(...a),
    setEmployeeLogin: (...a: unknown[]) => setEmployeeLogin(...a),
  },
}));

const emp = (x: Partial<Employee> = {}) => ({
  id: 'E1', name: 'Vyshnav', user: null, rev: 3, status: 'active', team: '', onboarding: [],
  ...x,
}) as unknown as Employee;
const vys: StaffLogin = { id: 'U1', name: 'Vyshnav K', email: 'vys@autobacs.test', username: '', role: 'staff', team: 'sales', active: true, linkedTo: null };
const ravi: StaffLogin = { id: 'U2', name: 'Ravi', email: '', username: 'ravi', role: 'staff', team: 'sales', active: true, linkedTo: { id: 'E9', name: 'Ravi', employeeCode: 'EMP-0009' } };

beforeEach(() => { searchLogins.mockReset(); employeeLogin.mockReset(); setEmployeeLogin.mockReset(); });

it('says the person cannot use the app until a login is linked, then links the picked login with the current rev', async () => {
  searchLogins.mockResolvedValue({ items: [vys, ravi] });
  setEmployeeLogin.mockResolvedValue({ employee: emp({ user: 'U1', rev: 4 }), login: vys });
  wrap(<LoginLink employee={emp()} />);
  expect(screen.getByText(/cannot use the app yet/)).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Link login' }));
  fireEvent.click(await screen.findByRole('button', { name: /Vyshnav K/ }));
  await waitFor(() => expect(setEmployeeLogin).toHaveBeenCalledWith('E1', 3, 'U1'));
});

it('a login another employee already has cannot be picked', async () => {
  searchLogins.mockResolvedValue({ items: [ravi] });
  wrap(<LoginLink employee={emp()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Link login' }));
  const btn = await screen.findByRole('button', { name: /Used by Ravi \(EMP-0009\)/ });
  expect((btn as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText(/@ravi/)).toBeTruthy();
});

it('shows the linked login and unlinks only after confirming', async () => {
  employeeLogin.mockResolvedValue({ login: vys });
  setEmployeeLogin.mockResolvedValue({ employee: emp(), login: null });
  const confirm = jest.spyOn(window, 'confirm');
  wrap(<LoginLink employee={emp({ user: 'U1' })} />);
  expect(await screen.findByText('Vyshnav K')).toBeTruthy();

  confirm.mockReturnValueOnce(false);
  fireEvent.click(screen.getByRole('button', { name: 'Unlink' }));
  expect(setEmployeeLogin).not.toHaveBeenCalled();

  confirm.mockReturnValueOnce(true);
  fireEvent.click(screen.getByRole('button', { name: 'Unlink' }));
  await waitFor(() => expect(setEmployeeLogin).toHaveBeenCalledWith('E1', 3, null));
  confirm.mockRestore();
});

it("shows the server's reason when a link is refused", async () => {
  searchLogins.mockResolvedValue({ items: [vys] });
  setEmployeeLogin.mockRejectedValue(new ApiError(409, 'This login is already linked to Ravi (EMP-0009)', '/hr/employees/E1/login'));
  wrap(<LoginLink employee={emp()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Link login' }));
  fireEvent.click(await screen.findByRole('button', { name: /Vyshnav K/ }));
  expect((await screen.findByRole('alert')).textContent).toMatch(/EMP-0009|changed|linked/i);
});

it('an exited employee has no link buttons', () => {
  wrap(<LoginLink employee={emp({ status: 'exited' })} />);
  expect(screen.queryByRole('button', { name: 'Link login' })).toBeNull();
});
