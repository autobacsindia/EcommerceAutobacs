import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import { postForm } from '@/lib/postForm';
import ProductChanges from './ProductChanges';

jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
jest.mock('@/lib/postForm', () => ({ postForm: jest.fn() }));
const get = apiClient.get as jest.Mock;
const post = apiClient.post as jest.Mock;
const send = postForm as jest.Mock;

const channels = [{ value: 'call', label: 'Phone call' }, { value: 'whatsapp', label: 'WhatsApp' }];
const s = (name: string) => ({ productId: 'p', variantId: null, name, image: '', quantity: 1 });
const change = (over = {}) => ({
  id: 'c1', lineId: 'l1', from: s('Roof rail X'), to: s('Roof rail Y'), by: 'Meera', at: '2026-12-28T06:00:00Z',
  agreement: { how: 'call', howLabel: 'Phone call', at: '2026-12-28T05:00:00Z', note: '', proof: [] },
  money: { old: 5000, new: 7000, difference: 2000, settlement: 'extra', extraSequence: 1 },
  moneyStatus: 'Waiting for the customer to pay', absorbReason: '', waitingForPayment: true, undone: null, canSettle: false, ...over,
});
const view = (over = {}) => ({ changes: [], changeable: [], invoiceNeedsReplacing: false, agreementChannels: channels, ...over });
const preview = (over = {}) => ({
  preview: {
    old: { name: 'Roof rail X', quantity: 1, amount: 5000 }, next: { name: 'Roof rail Y', quantity: 1, unitPrice: 7000, amount: 7000 },
    difference: 2000, settlement: 'extra', canAbsorb: true, orderTotal: { now: 7000, after: 9000 }, notes: ['The customer pays ₹2,000 more.'], ...over,
  },
});
const products = [
  { id: 'y', name: 'Roof rail Y', sku: 'Y1', image: '', price: 7000, available: true, variants: [] },
  { id: 'z', name: 'Roof rail Z', sku: '', image: '', price: 1, available: false, variants: [] },
];

function show(v: object) {
  get.mockImplementation((url: string) => Promise.resolve(url.includes('/search') ? { products } : v));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><ProductChanges orderId="o1" /></QueryClientProvider>);
}
beforeEach(() => jest.clearAllMocks());

async function pickY() {
  fireEvent.click(await screen.findByRole('button', { name: /Change product/ }));
  fireEvent.change(screen.getByLabelText('Search the new product'), { target: { value: 'roof' } });
  expect(await screen.findByRole('option', { name: /Roof rail Z/ })).toBeDisabled();
  fireEvent.click(screen.getByRole('option', { name: /Roof rail Y/ }));
}
const confirm = () => screen.getAllByRole('button', { name: 'Change product' }).at(-1)!;

it('shows nothing when there is nothing to show or the server refuses', async () => {
  const { container } = show(view());
  await waitFor(() => expect(get).toHaveBeenCalled());
  expect(container).toBeEmptyDOMElement();
});

it('sends the choice and the difference it showed, never a price, and only once the customer agreed', async () => {
  post.mockResolvedValue(preview());
  send.mockResolvedValue({ success: true });
  show(view({ changeable: [{ lineId: 'l1', name: 'Roof rail X', quantity: 1 }] }));
  await pickY();
  expect(await screen.findByText('₹2,000 more to pay')).toBeInTheDocument();
  expect(confirm()).toBeDisabled(); // how the customer agreed is missing
  fireEvent.change(screen.getByLabelText('How did the customer agree?'), { target: { value: 'call' } });
  await waitFor(() => expect(confirm()).toBeEnabled());
  fireEvent.click(confirm());
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  const [url, form] = send.mock.calls[0];
  expect(url).toBe('/staff/work/orders/o1/lines/l1/change-product');
  expect(Object.fromEntries((form as FormData).entries())).toMatchObject({ product: 'y', quantity: '1', expectedDifference: '2000', agreedHow: 'call' });
  expect([...(form as FormData).keys()]).not.toContain('price');
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
});

it('the old price needs a written reason', async () => {
  post.mockResolvedValue(preview());
  show(view({ changeable: [{ lineId: 'l1', name: 'Roof rail X', quantity: 1 }] }));
  await pickY();
  fireEvent.change(screen.getByLabelText('How did the customer agree?'), { target: { value: 'call' } });
  fireEvent.click(await screen.findByLabelText('Give the new product at the old price'));
  await waitFor(() => expect(post).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ absorb: true })));
  await screen.findByText('₹2,000 more to pay');
  expect(confirm()).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/^Why\?/), { target: { value: 'Three weeks late' } });
  await waitFor(() => expect(confirm()).toBeEnabled());
});

it('a retry after a failed save keeps the same key', async () => {
  post.mockResolvedValue(preview());
  send.mockRejectedValue({ rawData: { message: 'The amounts changed.' } });
  show(view({ changeable: [{ lineId: 'l1', name: 'Roof rail X', quantity: 1 }] }));
  await pickY();
  fireEvent.change(screen.getByLabelText('How did the customer agree?'), { target: { value: 'call' } });
  await waitFor(() => expect(confirm()).toBeEnabled());
  fireEvent.click(confirm());
  expect(await screen.findByText('The amounts changed.')).toBeInTheDocument();
  await waitFor(() => expect(confirm()).toBeEnabled());
  fireEvent.click(confirm());
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(send.mock.calls[0][1].get('clientKey')).toBe(send.mock.calls[1][1].get('clientKey'));
});

it('history: who, when, how agreed, and the hold; no amounts for a team that sees none', async () => {
  show(view({ changes: [change({ money: null, moneyStatus: '' })], invoiceNeedsReplacing: true }));
  expect(await screen.findByText(/Changed by Meera.*agreed \(Phone call\)/)).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('Do not buy or send');
  expect(screen.getByText(/GST invoice on this order still shows the old product/)).toBeInTheDocument();
  expect(screen.queryByText(/₹/)).not.toBeInTheDocument();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

it('taking a change back needs a reason', async () => {
  post.mockResolvedValue({ success: true });
  show(view({ changes: [change({ canSettle: true })] }));
  fireEvent.click(await screen.findByRole('button', { name: 'Take the change back' }));
  expect(screen.getByRole('button', { name: 'Take the change back' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/Why is the change taken back/), { target: { value: 'Customer said no' } });
  fireEvent.click(screen.getByRole('button', { name: 'Take the change back' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/orders/o1/product-changes/c1/settle', { action: 'undo', reason: 'Customer said no' }));
});

it('never says "more to pay" for money the customer does not owe', async () => {
  const agreement = { how: 'whatsapp', howLabel: 'WhatsApp', at: '2026-12-28T05:00:00Z', note: '', proof: [] };
  show(view({ changes: [
    change({ id: 'a', agreement, waitingForPayment: false, moneyStatus: 'Given at the old price', money: { old: 5000, new: 7000, difference: 2000, settlement: 'absorbed', extraSequence: 1 } }),
    change({ id: 'b', waitingForPayment: false, moneyStatus: 'The extra charge was cancelled', undone: { by: 'Meera', at: '2026-12-28T07:00:00Z', reason: 'Customer said no' } }),
  ] }));
  expect(await screen.findByText('₹5,000 → ₹7,000 · ₹2,000 given away · Given at the old price')).toBeInTheDocument();
  expect(screen.getByText('₹5,000 → ₹7,000')).toBeInTheDocument();
  expect(screen.queryByText(/more to pay/)).not.toBeInTheDocument();
  expect(screen.getByText(/Customer agreed \(WhatsApp\) on/)).toBeInTheDocument();
});
