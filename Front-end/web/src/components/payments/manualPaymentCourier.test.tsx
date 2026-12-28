/** Accounts' "Add payment" to a saved courier partner: what is sent, and when it is offered. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AddManualPayment from './AddManualPayment';

const get = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: jest.fn() } }));
const postForm = jest.fn();
jest.mock('./api', () => ({ ...jest.requireActual('./api'), postForm: (...a: unknown[]) => postForm(...a) }));

const show = () => {
  const onDone = jest.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <AddManualPayment onDone={onDone} onCancel={() => {}} />
    </QueryClientProvider>,
  );
  return onDone;
};

beforeEach(() => {
  postForm.mockReset().mockResolvedValue({ request: { id: 'r1' } });
  get.mockReset().mockImplementation((url: string) => Promise.resolve(url.startsWith('/courier-partners')
    ? { partners: [{ id: 'c1', name: 'DTDC Express', active: true }], nextAfter: null, sort: 'name' }
    : { options: { categories: [{ value: 'other', label: 'Others' }] }, suppliers: [], nextAfter: null }));
});

it('sends the picked partner, with no category, supplier or typed name', async () => {
  const onDone = show();
  fireEvent.click(screen.getByLabelText('Courier partner'));
  expect(screen.queryByLabelText('What it was for')).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Amount (₹)'), { target: { value: '850' } });
  fireEvent.submit(screen.getByRole('form'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Choose the courier partner');
  expect(postForm).not.toHaveBeenCalled();

  fireEvent.focus(screen.getByRole('combobox', { name: 'Courier partner' }));
  fireEvent.click(await screen.findByRole('option', { name: 'DTDC Express' }));
  fireEvent.submit(screen.getByRole('form'));
  await waitFor(() => expect(onDone).toHaveBeenCalledWith({ id: 'r1' }));
  const [url, form] = postForm.mock.calls[0] as [string, FormData];
  expect(url).toBe('/payment-requests/manual');
  expect(form.get('courierPartnerId')).toBe('c1');
  expect(form.get('amount')).toBe('850');
  for (const k of ['category', 'supplierId', 'payee']) expect(form.has(k)).toBe(false);
});

it('is offered only for procurement and operations; another team goes back to a normal payee', () => {
  show();
  fireEvent.click(screen.getByLabelText('Courier partner'));
  fireEvent.change(screen.getByLabelText('For team'), { target: { value: 'marketing' } });
  expect(screen.queryByLabelText('Courier partner')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Paid to (name)')).toBeInTheDocument();
  expect(screen.getByLabelText('What it was for')).toBeInTheDocument();
});
