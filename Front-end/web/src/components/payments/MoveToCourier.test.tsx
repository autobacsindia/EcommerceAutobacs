/**
 * "Move to courier partner" on an ordinary expense: shown only when the server allows it,
 * says where the money will go before saving, and sends only the partner and the version.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import MoveToCourier from './MoveToCourier';
import type { PaymentRequest } from './api';

const get = jest.fn();
const post = jest.fn();
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) },
}));

const partner = (id: string, name: string, payment: object) => ({ id, name, payment, active: true, can: { edit: true, recordPayment: true } });
const RAJ = partner('c1', 'Raj DTDC/VRL', { method: 'qr', hasQr: true });
const BARE = partner('c2', 'New courier', { method: 'none' });
const NO_PICTURE = partner('c3', 'Half saved', { method: 'qr', hasQr: false });
const request = (may = true) => ({ id: 'r1', amount: 700, rev: 2, can: { moveToCourier: may } }) as unknown as PaymentRequest;
const onSaved = jest.fn();
const show = (r: PaymentRequest) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MoveToCourier r={r} onSaved={onSaved} /></QueryClientProvider>,
);
const NAMES: Record<string, string> = { c1: RAJ.name, c2: BARE.name, c3: NO_PICTURE.name };
const openAndPick = async (id: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'Move to courier partner' }));
  fireEvent.focus(screen.getByLabelText('Courier partner'));
  fireEvent.click(await screen.findByRole('option', { name: NAMES[id] }));
};

beforeEach(() => {
  get.mockReset().mockResolvedValue({ partners: [RAJ, BARE, NO_PICTURE], nextAfter: null, sort: 'name' });
  post.mockReset();
  onSaved.mockReset();
});

it('is hidden when the server does not allow it, and loads nothing until opened', () => {
  const { container } = show(request(false));
  expect(container).toBeEmptyDOMElement();
  show(request());
  expect(get).not.toHaveBeenCalled();
});

it('shows the saved pay details, then moves it with the partner and version only', async () => {
  const next = { ...request(false), rev: 3 };
  post.mockResolvedValue({ request: next });
  show(request());
  await openAndPick('c1');
  expect(screen.getByText('QR code (scan to pay)')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Move' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(onSaved.mock.calls[0][0]).toBe(next);
  expect(post).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledWith('/payment-requests/r1/courier-partner', { courierPartnerId: 'c1', rev: 2 });
});

it.each(['c2', 'c3'])('cannot move to a partner that cannot be paid yet (%s)', async (id) => {
  show(request());
  await openAndPick(id);
  expect(screen.getByText(/No pay details are saved for them yet/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Move' })).toBeDisabled();
});

it('shows the server\'s refusal and keeps the form open', async () => {
  post.mockRejectedValue(new Error('This request has just been updated by someone else.'));
  show(request());
  await openAndPick('c1');
  fireEvent.click(screen.getByRole('button', { name: 'Move' }));
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(onSaved).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Move' })).toBeEnabled();
});
