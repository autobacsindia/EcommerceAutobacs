import type { ReactNode } from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import apiClient from '@/lib/api';
import FeatureSwitchesPage from './FeatureSwitchesPage';

/**
 * The Developer head's "Feature switches" page: lists each app's switches, flips one
 * (re-reading after — never optimistic), asks for the name before turning a risky
 * switch off, and is read-only for anyone else (the API enforces it too).
 */

jest.mock('@/lib/api', () => ({ __esModule: true, default: { get: jest.fn(), patch: jest.fn() } }));
let mockUser: unknown = null;
jest.mock('@/context/AuthContext', () => ({ useAuth: () => ({ user: mockUser }) }));
let streamListener: { onMessage: (e: { type: string; timestamp: number }) => void } | null = null;
jest.mock('@/hooks/useChatStream', () => ({
  useChatStream: (l: { onMessage: (e: { type: string; timestamp: number }) => void }) => { streamListener = l; },
}));

const api = apiClient as unknown as { get: jest.Mock; patch: jest.Mock };
const head = { role: 'staff', staff: { team: 'developer', isHead: true } };

const sw = (key: string, label: string, extra = {}) => ({
  key, label, description: `${label} description`, risky: false, defaultEnabled: true, enabled: true, updatedAt: null, updatedBy: null, ...extra,
});
const payload = (garageOn = true) => ({
  apps: [
    { app: 'customer-app', label: 'Autobacs customer app', audience: 'public', flags: [sw('garage-3d', 'Garage (3D car)', { enabled: garageOn })] },
    { app: 'rv-team', label: 'RV Team (employee app)', audience: 'staff', flags: [sw('clock-in', 'Clock-in (face check)', { risky: true })] },
  ],
});

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  return render(<FeatureSwitchesPage />, { wrapper });
}

beforeEach(() => {
  api.get.mockReset(); api.patch.mockReset();
  api.get.mockResolvedValue(payload());
  api.patch.mockResolvedValue({ success: true });
  mockUser = head;
  streamListener = null;
});

it('lists the first app\'s switches and flips one, then re-reads', async () => {
  renderPage();
  const toggle = await screen.findByRole('switch', { name: /Garage \(3D car\): on/ });
  api.get.mockResolvedValue(payload(false));
  fireEvent.click(toggle);
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/features/manage/customer-app/garage-3d', { enabled: false }));
  expect(await screen.findByRole('switch', { name: /Garage \(3D car\): off/ })).toBeInTheDocument();
});

it('asks for the name before turning a risky switch off', async () => {
  renderPage();
  fireEvent.click(await screen.findByRole('tab', { name: /RV Team/ }));
  fireEvent.click(screen.getByRole('switch', { name: /Clock-in/ }));
  expect(api.patch).not.toHaveBeenCalled();
  const turnOff = screen.getByRole('button', { name: 'Turn off' });
  expect(turnOff).toBeDisabled();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'clock-in (face check)' } });
  fireEvent.click(turnOff);
  await waitFor(() => expect(api.patch).toHaveBeenCalledWith(
    '/features/manage/rv-team/clock-in', { enabled: false, confirm: 'clock-in (face check)' },
  ));
});

it('is read-only for an admin', async () => {
  mockUser = { role: 'admin' };
  renderPage();
  const toggle = await screen.findByRole('switch', { name: /Garage/ });
  expect(toggle).toBeDisabled();
  expect(screen.getByText(/only the Developer head can change them/)).toBeInTheDocument();
});

it('re-reads when another tab changes a switch', async () => {
  renderPage();
  await screen.findByRole('switch', { name: /Garage/ });
  const calls = api.get.mock.calls.length;
  streamListener?.onMessage({ type: 'features', timestamp: Date.now() });
  await waitFor(() => expect(api.get.mock.calls.length).toBeGreaterThan(calls));
});

it('shows the server\'s refusal', async () => {
  api.patch.mockRejectedValue(new Error('Only the Developer head can change feature switches'));
  renderPage();
  fireEvent.click(await screen.findByRole('switch', { name: /Garage/ }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Only the Developer head');
});
