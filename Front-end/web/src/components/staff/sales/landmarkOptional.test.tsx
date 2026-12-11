/**
 * Owner, 2026-12-10: "when creating a quotation, landmark should be optional".
 * The quotation form saves with no landmark; a typed one is still checked; the
 * website checkout rule (lib/deliveryAddress.ts default) still requires one.
 */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import NewSalesOrderForm from './NewSalesOrderForm';
import { ADDRESS_MESSAGES, firstAddressProblem } from '@/lib/deliveryAddress';

const get = jest.fn();
const post = jest.fn();
jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: (...a: unknown[]) => get(...a), post: (...a: unknown[]) => post(...a) } }));
const push = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
jest.mock('next/link', () => ({ __esModule: true, default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

const fill = (labelText: RegExp, value: string) => fireEvent.change(screen.getByLabelText(labelText), { target: { value } });

function renderForm() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NewSalesOrderForm />
    </QueryClientProvider>,
  );
}

function fillAndSubmit(landmark: string) {
  renderForm();
  fireEvent.click(screen.getByRole('radio', { name: /B2C — retail/ }));
  fill(/^Name$/, 'Ravi Kumar');
  fill(/Mobile \(WhatsApp\)/, '98765 43210');
  fill(/House name \/ flat/, 'Flat 4B'); fill(/Street \/ Area/, '12 MG Road'); fill(/^Landmark/, landmark);
  fill(/^City$/, 'Pune');
  fill(/^State$/, 'Maharashtra');
  fill(/PIN code/, '411001');
  fireEvent.click(screen.getByRole('button', { name: /Custom item \(not in the catalogue\)/ }));
  fireEvent.change(screen.getByLabelText('Custom item name'), { target: { value: 'Labour' } });
  fireEvent.change(screen.getByLabelText(/Price for Labour/), { target: { value: '500' } });
  fireEvent.click(screen.getByRole('button', { name: /Create quotation/ }));
}

beforeEach(() => {
  get.mockReset().mockResolvedValue({ products: [] });
  push.mockReset();
  post.mockReset().mockResolvedValue({ quotation: { id: 'q1' } });
});

it('labels the landmark as optional', () => {
  renderForm();
  expect(screen.getByLabelText(/^Landmark \(optional\)/)).toBeInTheDocument();
});

it('creates a quotation with no landmark', async () => {
  fillAndSubmit('');
  await waitFor(() => expect(post).toHaveBeenCalled());
  expect(post.mock.calls[0][1].shippingAddress).toMatchObject({ houseNumber: 'Flat 4B', addressLine1: '12 MG Road', landmark: '' });
});

it('still blocks a junk landmark when one is typed', async () => {
  fillAndSubmit('-');
  expect(await screen.findAllByText(ADDRESS_MESSAGES.landmarkJunk)).not.toHaveLength(0);
  expect(post).not.toHaveBeenCalled();
});

it('the website checkout rule (default) still requires a landmark', () => {
  const addr = { houseNumber: 'Flat 4B', addressLine1: '12 MG Road', landmark: '' };
  expect(firstAddressProblem(addr)).toBe(ADDRESS_MESSAGES.landmarkRequired);
  expect(firstAddressProblem(addr, { landmarkOptional: true })).toBeNull();
});
