/** "Edit" on a seller's own order: what is open, what is locked and why, and saving. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import EditOrderButton from './EditOrderButton';

const get = jest.fn();
const patch = jest.fn();
const message = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), patch: (...a: unknown[]) => patch(...a) } }));
jest.mock('@/components/ui/ActionMessage', () => ({ showActionMessage: (m: unknown) => message(m) }));
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

const order = (edit: object) => ({
  order: {
    id: 'o1', orderNumber: 'SAMPLE01', status: 'processing', paymentStatus: 'pending', totalAmount: 42400, items: [],
    shippingAddress: { fullName: 'Asha Sample', phone: '9876543210', houseNumber: 'Flat 4B', addressLine1: 'Marine Drive, Ernakulam', landmark: 'Opp. Lulu Mall', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
    edit: {
      delivery: { allowed: true, reason: null },
      products: { allowed: false, reason: 'Ask Accounts if the price must change.', quotationId: null },
      changes: [], ...edit,
    },
  },
});

const open = async () => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <EditOrderButton orderId="o1" orderNumber="SAMPLE01" />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Edit order SAMPLE01' }));
  await waitFor(() => expect(screen.queryByText(/Loading the order/)).not.toBeInTheDocument());
};

beforeEach(() => { get.mockReset(); patch.mockReset(); message.mockReset(); });

it('saves delivery details to the seller route, with what the form opened with', async () => {
  get.mockResolvedValue(order({}));
  patch.mockResolvedValue(order({}));
  await open();
  fireEvent.change(screen.getByLabelText(/House name/), { target: { value: 'Flat 9C' } });
  fireEvent.change(screen.getByLabelText(/Why are you changing it/), { target: { value: 'Right flat' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save address' }));

  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(patch).toHaveBeenCalledWith('/staff/sales/orders/o1/shipping-address', expect.objectContaining({
    address: expect.objectContaining({ houseNumber: 'Flat 9C' }),
    was: expect.objectContaining({ houseNumber: 'Flat 4B' }),
    reason: 'Right flat',
  }));
  expect(message).toHaveBeenCalledWith(expect.objectContaining({ title: 'Delivery details saved on SAMPLE01' }));
});

it("shows the server's refusal and keeps the window open", async () => {
  get.mockResolvedValue(order({}));
  patch.mockRejectedValue({ rawData: { message: 'Someone else just changed this address. Reload and try again.' } });
  await open();
  fireEvent.change(screen.getByLabelText(/Why are you changing it/), { target: { value: 'Right flat' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save address' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/Someone else/);
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  expect(message).not.toHaveBeenCalled();
});

it('unpaid: products open through the quotation', async () => {
  get.mockResolvedValue(order({ products: { allowed: true, reason: null, quotationId: 'q1' } }));
  await open();
  expect(screen.getByRole('link', { name: 'Edit products and price' })).toHaveAttribute('href', '/team/sales/quotations/q1/edit');
});

it('sent: no form, and each locked part says why', async () => {
  get.mockResolvedValue(order({
    delivery: { allowed: false, reason: 'This order has already been shipped.' },
    changes: [{ at: '2027-01-02T09:00:00.000Z', by: 'Sample Seller', reason: 'Wrong flat', fields: [{ label: 'City', from: 'Kochi', to: 'Ernakulam' }] }],
  }));
  await open();
  expect(screen.getByText('This order has already been shipped.')).toBeInTheDocument();
  expect(screen.getByText('Ask Accounts if the price must change.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Save address' })).not.toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Edit products and price' })).not.toBeInTheDocument();
  expect(screen.getByText(/Sample Seller · Wrong flat/)).toBeInTheDocument();
});

it('Escape closes it', async () => {
  get.mockResolvedValue(order({}));
  await open();
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});
