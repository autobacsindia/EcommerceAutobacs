/** Carkart requests in the sales panel: take it, share it, and what is hidden until then. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import QuotationDetail from './QuotationDetail';
import NewSalesOrderForm from './NewSalesOrderForm';
import type { Quotation } from './types';

const get = jest.fn();
const post = jest.fn();
const put = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a), put: (...a: unknown[]) => put(...a) } }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

const wrap = (ui: React.ReactNode) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>,
);
const PARTNER = { companyName: 'Kerala Spares', note: 'Need before Friday', requestedAt: '2026-12-22T10:00:00Z', unclaimed: true, shared: false, sharedAt: null, sharedByName: null };
const quote = (partner: object, over = {}) => ({
  id: 'q1', number: 'QT-7F3A91C2', version: 1, status: 'open', customer: { name: 'Ravi', email: '', phone: '9820917286' },
  shippingAddress: { houseNumber: 'Shop 4', addressLine1: 'MG Road, Edappally', city: 'Kochi', state: 'Kerala', postalCode: '682024' },
  items: [{ product: 'p1', variantId: null, variantLabel: null, custom: false, name: 'Brake pad', image: '', quantity: 250, price: 920, listPrice: 1000 }],
  subtotal: 230000, discount: null, totalAmount: 230000, notes: '', validUntil: '2026-12-29T10:00:00Z', salesPerson: null, orderId: null,
  buyer: { type: 'enterprise', legalName: 'Kerala Spares', gstin: '27AAPFU0939F1ZV', billingAddress: null },
  createdAt: '2026-12-22T10:00:00Z', updatedAt: '2026-12-22T10:00:00Z', revisions: [], partner: { ...PARTNER, ...partner }, ...over,
}) as unknown as Quotation;
const show = (q: Quotation) => { get.mockImplementation((url: string) => Promise.resolve(url.includes('/quotations/') ? { quotation: q } : {})); wrap(<QuotationDetail id="q1" />); };

beforeEach(() => { get.mockReset(); post.mockReset().mockResolvedValue({}); put.mockReset(); });

it('an untaken request offers only "Take this request"', async () => {
  show(quote({}));
  expect(await screen.findByText('Carkart request from Kerala Spares')).toBeInTheDocument();
  expect(screen.getByText('New request')).toBeInTheDocument();
  expect(screen.getByText(/Need before Friday/)).toBeInTheDocument();
  expect(screen.queryByText(/create order/)).toBeNull();
  expect(screen.queryByText('Edit')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Take this request' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/sales/quotations/q1/claim', {}));
});

it('says who took it first when two sellers tap at once', async () => {
  post.mockRejectedValue({ rawData: { message: 'Asha has already taken this request.' } });
  show(quote({}));
  fireEvent.click(await screen.findByRole('button', { name: 'Take this request' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Asha has already taken this request.');
});

it('a taken request is shared from here; a shared one is not offered again', async () => {
  show(quote({ unclaimed: false }));
  expect(await screen.findByText('Not shared with the buyer yet')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Share in their app' }));
  await waitFor(() => expect(post).toHaveBeenCalledWith('/staff/sales/quotations/q1/share', {}));
});

it('waits for the discount approval before sharing', async () => {
  show(quote({ unclaimed: false }, { approval: { state: 'needed', threshold: 10, percent: 30 } }));
  expect(await screen.findByText(/Get the discount approved/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Share in their app' })).toBeNull();
});

it('shared: the buyer can accept', async () => {
  show(quote({ unclaimed: false, shared: true, sharedAt: '2026-12-22T11:00:00Z' }));
  expect(await screen.findByText(/The buyer can accept it in their app/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Share in their app' })).toBeNull();
});

it('a bulk quantity can be typed when editing a Carkart quotation, and not on others', () => {
  const { unmount } = wrap(<NewSalesOrderForm quotation={quote({ unclaimed: false })} />);
  const field = screen.getByLabelText('Quantity for Brake pad');
  expect(field).toHaveValue(250);
  fireEvent.change(field, { target: { value: '99999' } });
  expect(field).toHaveValue(10000);
  unmount();
  wrap(<NewSalesOrderForm quotation={quote({}, { partner: null })} />);
  expect(screen.queryByLabelText('Quantity for Brake pad')).toBeNull();
});
