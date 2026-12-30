/** Phones card: shows a phone waiting for HR, approves only after the server confirms, errors, empty. */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { ApiError } from '@/lib/api-types';
import DevicesPanel from './DevicesPanel';
import { deferred, wrap } from './testUtils';

const employeeDevices = jest.fn();
const approveDevice = jest.fn();
const mockTold = jest.fn();
jest.mock('@/components/ui/ActionMessage', () => ({ ...jest.requireActual('@/components/ui/ActionMessage'), showActionMessage: (m: unknown) => mockTold(m) }));
beforeEach(() => mockTold.mockReset());
jest.mock('@/lib/hr/api', () => ({
  hrApi: {
    employeeDevices: (...a: unknown[]) => employeeDevices(...a),
    approveDevice: (...a: unknown[]) => approveDevice(...a),
  },
}));

const phone = (over: Record<string, unknown> = {}) => ({
  deviceId: 'dev-1', platform: 'android', model: 'Pixel 8', active: true, pendingApproval: false,
  boundAt: '2026-12-10T04:30:00Z', approvedBy: null, revokedAt: null, ...over,
});
const oldPhone = phone({ deviceId: 'old', model: 'Redmi 9', boundAt: '2026-11-01T04:30:00Z', active: false });
const waiting = phone({ deviceId: 'new-2', model: 'Galaxy A15', active: false, pendingApproval: true, boundAt: '2026-12-14T04:30:00Z' });

beforeEach(() => { employeeDevices.mockReset(); approveDevice.mockReset(); });

it('says there is no phone yet', async () => {
  employeeDevices.mockResolvedValue({ items: [] });
  wrap(<DevicesPanel employeeId="E1" />);
  expect(await screen.findByText(/no phone yet/i)).toBeTruthy();
});

it('shows the phone in use and hides old, switched-off phones', async () => {
  employeeDevices.mockResolvedValue({ items: [phone(), oldPhone] });
  wrap(<DevicesPanel employeeId="E1" />);
  expect(await screen.findByText('Pixel 8')).toBeTruthy();
  expect(screen.getByText('In use')).toBeTruthy();
  expect(screen.queryByText('Redmi 9')).toBeNull();
  expect(screen.queryByRole('button', { name: /approve/i })).toBeNull();
});

it('approves a waiting phone and updates only after the server confirms', async () => {
  employeeDevices.mockResolvedValueOnce({ items: [phone(), waiting] });
  const d = deferred<unknown>();
  approveDevice.mockReturnValue(d.promise);
  wrap(<DevicesPanel employeeId="E1" />);
  fireEvent.click(await screen.findByRole('button', { name: /approve this phone/i }));
  await waitFor(() => expect(approveDevice).toHaveBeenCalledWith('E1', 'new-2'));
  // Still waiting until the server answers.
  expect(screen.getByText('Waiting for you')).toBeTruthy();
  employeeDevices.mockResolvedValueOnce({ items: [phone({ deviceId: 'new-2', model: 'Galaxy A15', approvedBy: 'hr1' })] });
  d.resolve({ device: {} });
  await waitFor(() => expect(screen.queryByText('Waiting for you')).toBeNull());
  expect(screen.getByText('Galaxy A15')).toBeTruthy();
  expect(screen.getByText('In use')).toBeTruthy();
});

it('shows the server error and keeps the phone waiting', async () => {
  employeeDevices.mockResolvedValue({ items: [waiting] });
  approveDevice.mockRejectedValue(new ApiError(404, 'No phone is waiting for approval with that id', '/x'));
  wrap(<DevicesPanel employeeId="E1" />);
  fireEvent.click(await screen.findByRole('button', { name: /approve this phone/i }));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByText('Waiting for you')).toBeTruthy();
});

it('read-only (exited employee) shows no approve button', async () => {
  employeeDevices.mockResolvedValue({ items: [waiting] });
  wrap(<DevicesPanel employeeId="E1" readOnly />);
  expect(await screen.findByText('Waiting for you')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /approve/i })).toBeNull();
});

it('shows a friendly error when the list fails', async () => {
  employeeDevices.mockRejectedValue(new ApiError(500, 'x', '/x'));
  wrap(<DevicesPanel employeeId="E1" />);
  expect(await screen.findByRole('alert')).toBeTruthy();
});
