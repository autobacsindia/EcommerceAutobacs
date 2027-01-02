/**
 * The customer call on an order and GTM's list: what each person sees, what the form sends,
 * and the empty, error, conflict and double-tap cases. The rules are the server's (lifeCycle.test.js).
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import LifeCycleCard from './LifeCycleCard';
import CustomerCallsList from './CustomerCallsList';
import type { LifeCycle } from './api';

const get = jest.fn();
const put = jest.fn();
const post = jest.fn();
let mockOn = true;
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), put: (...a: unknown[]) => put(...a), post: (...a: unknown[]) => post(...a) } }));
jest.mock('@/lib/features/useFeature', () => ({ useFeature: () => mockOn }));
jest.mock('@/components/ui/DateField', () => ({
  DateField: ({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) => <input id={id} value={value} onChange={(e) => onChange(e.target.value)} />,
}));

const ID = '6a1b2c3d4e5f6a7b8c9d0e1f';
const wrap = (ui: React.ReactNode) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } })}>{ui}</QueryClientProvider>,
);
const toCall: LifeCycle = {
  orderId: ID, rev: 0, teamSale: true, call: null, can: { call: true, release: false, feedback: false }, history: [], held: '', release: null, feedback: null,
  waiting: [{ key: 'call', team: 'sales', text: 'Call the customer', mine: true }],
};
const called: LifeCycle = {
  ...toCall, rev: 1, waiting: [], call: { at: '2027-01-04T06:00:00Z', by: 'Asha', needs: 'Black, not silver', fitting: true, handoverDate: '2027-01-09' },
};
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save the call' }));
const fill = () => {
  fireEvent.change(screen.getByLabelText('What the customer needs'), { target: { value: '  Black, not silver ' } });
  fireEvent.click(screen.getByLabelText('Yes, find an installer'));
  fireEvent.change(screen.getByLabelText(/Handover date/), { target: { value: '2027-01-09' } });
};

beforeEach(() => { mockOn = true; get.mockReset(); put.mockReset(); post.mockReset(); });

it('switched off, or an order from before it: nothing shows, and off asks nothing', async () => {
  mockOn = false;
  const off = wrap(<LifeCycleCard orderId={ID} />);
  expect(off.container).toBeEmptyDOMElement();
  expect(get).not.toHaveBeenCalled();
  off.unmount();
  mockOn = true;
  get.mockResolvedValue({ lifeCycle: null });
  const { container } = wrap(<LifeCycleCard orderId={ID} />);
  await waitFor(() => expect(container).toBeEmptyDOMElement());
});

it('GTM fills the call in once; a double click sends one, and everyone then sees the date', async () => {
  get.mockResolvedValue({ lifeCycle: toCall });
  put.mockResolvedValue({ lifeCycle: called });
  wrap(<LifeCycleCard orderId={ID} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Record the call' }));
  save();
  expect(screen.getByRole('alert')).toHaveTextContent('Write what the customer needs.');
  fill();
  save(); save();
  expect(await screen.findByText(/Handover on/)).toBeInTheDocument();
  expect(put).toHaveBeenCalledTimes(1);
  expect(put).toHaveBeenCalledWith(`/staff/life-cycle/${ID}/call`, { needs: 'Black, not silver', fitting: true, handoverDate: '2027-01-09', rev: 0, requestId: expect.stringMatching(/^[\w-]{8,64}$/) });
  expect(screen.getByText('Yes, we arrange it')).toBeInTheDocument();
});

it('a failed save keeps what was typed, and sending it again is the same request', async () => {
  get.mockResolvedValue({ lifeCycle: toCall });
  put.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ lifeCycle: called });
  wrap(<LifeCycleCard orderId={ID} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Record the call' }));
  fill();
  save();
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  save();
  await screen.findByText(/Handover on/);
  expect(put.mock.calls[0][1].requestId).toBe(put.mock.calls[1][1].requestId);
});

it('other teams read it and cannot change it', async () => {
  get.mockResolvedValue({ lifeCycle: { ...called, can: { call: false, release: false, feedback: false } } });
  wrap(<LifeCycleCard orderId={ID} />);
  expect(await screen.findByText('Black, not silver')).toBeInTheDocument();
  expect(screen.queryByRole('button')).toBeNull();
});

it('could not load: says so and tries again', async () => {
  get.mockRejectedValue(new Error('down'));
  wrap(<LifeCycleCard orderId={ID} />);
  expect(await screen.findByText('Could not load the customer call.', {}, { timeout: 4000 })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
});

it('the list: who to call, or that everyone has been called', async () => {
  const row = { id: ID, orderNumber: 'AB1', createdAt: '2027-01-04T05:00:00Z', orderStatus: 'processing', customer: { name: 'Made Up', phone: '+919000000001' }, city: 'Kochi', soldBy: 'Website', items: ['Roof rack × 1'] };
  get.mockImplementation((url: string) => Promise.resolve(url.includes('/calls') ? { calls: [row], nextCursor: null } : { lifeCycle: toCall }));
  const { unmount } = wrap(<CustomerCallsList />);
  fireEvent.click(await screen.findByRole('button', { name: /Made Up/ }));
  expect(screen.getByRole('link', { name: /90000 00001/ })).toHaveAttribute('href', 'tel:+919000000001');
  expect(await screen.findByRole('button', { name: 'Record the call' })).toBeInTheDocument();
  unmount();
  get.mockResolvedValue({ calls: [], nextCursor: null });
  wrap(<CustomerCallsList />);
  expect(await screen.findByText('Every customer has been called.')).toBeInTheDocument();
});

it('held: everyone sees why; a head allows it once, with a reason', async () => {
  const held: LifeCycle = { ...toCall, held: 'GTM has not called this customer yet.', can: { call: false, release: true, feedback: false } };
  get.mockResolvedValue({ lifeCycle: held });
  post.mockResolvedValue({ lifeCycle: { ...held, rev: 1, held: '', can: { call: false, release: false, feedback: false }, release: { at: '2027-01-04T06:00:00Z', by: 'Anand', reason: 'At the counter' } } });
  wrap(<LifeCycleCard orderId={ID} />);
  expect(await screen.findByText(/Do not dispatch yet/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Allow dispatch without the call' }));
  fireEvent.click(screen.getByRole('button', { name: 'Allow dispatch' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Write the reason.');
  fireEvent.change(screen.getByLabelText(/Why may the goods leave/), { target: { value: ' At the counter ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Allow dispatch' }));
  fireEvent.click(screen.getByRole('button', { name: 'Allow dispatch' }));
  expect(await screen.findByText(/Dispatch allowed before the call/)).toBeInTheDocument();
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith(`/staff/life-cycle/${ID}/release`, { reason: 'At the counter', rev: 0, requestId: expect.stringMatching(/^[\w-]{8,64}$/) });
  expect(screen.queryByText(/Do not dispatch yet/)).toBeNull();
});

it('after the handover: GTM writes what the customer said; a problem needs words', async () => {
  const due: LifeCycle = { ...toCall, rev: 1, can: { call: false, release: false, feedback: true }, waiting: [] };
  get.mockResolvedValue({ lifeCycle: due });
  put.mockResolvedValue({ lifeCycle: { ...due, rev: 2, can: { ...due.can, feedback: false }, feedback: { at: '2027-01-09T06:00:00Z', by: 'Asha', result: 'problem', note: 'A light is out' } } });
  wrap(<LifeCycleCard orderId={ID} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Record how it went' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Choose how it went.');
  fireEvent.click(screen.getByLabelText('There is a problem'));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Write what the problem is');
  fireEvent.change(screen.getByLabelText('What is the problem?'), { target: { value: 'A light is out' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByText('The customer reported a problem')).toBeInTheDocument();
  expect(put).toHaveBeenCalledWith(`/staff/life-cycle/${ID}/feedback`, { result: 'problem', note: 'A light is out', rev: 1, requestId: expect.any(String) });
});
