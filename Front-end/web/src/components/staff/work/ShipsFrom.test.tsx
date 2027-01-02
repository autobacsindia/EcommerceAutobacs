import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ShipsFrom from './ShipsFrom';
import type { WorkOrder, WorkShipsFrom } from './types';

const post = jest.fn();
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: { get: jest.fn(async () => ({ cities: ['Delhi', 'Kochi', 'Mumbai'] })), post: (...a: unknown[]) => post(...a) },
}));

const place = (over = {}) => ({ own: false, supplierName: 'Sharma Traders', confirmedCity: '', suggestedCity: 'Delhi', label: '', ...over });
const block = (over: Partial<WorkShipsFrom> = {}): WorkShipsFrom => ({
  rev: null, canConfirm: true, reason: '', confirmedAt: null, confirmedBy: '',
  customer: { confirmed: false, from: 'Our nationwide warehouse network', to: 'Kochi, Kerala', note: '' },
  lines: [{ itemId: 'i1', settable: true, stageLabel: 'In Stock', places: [place()] }],
  ...over,
});
const show = (shipsFrom: WorkShipsFrom | null | undefined, onDone = jest.fn()) => {
  const order = { id: 'o1', lines: [{ itemId: 'i1', name: 'Jerry Can', variantLabel: null }], shipsFrom } as unknown as WorkOrder;
  return { onDone, ...render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><ShipsFrom order={order} onDone={onDone} /></QueryClientProvider>,
  ) };
};
const select = () => screen.getByLabelText('City for Jerry Can, Sharma Traders') as HTMLInputElement;
const button = () => screen.getByRole('button', { name: /Confirm and tell the customer/ });

beforeEach(() => post.mockReset());

it.each([null, undefined])('switched off, or an older server (%s): nothing', (s) => {
  expect(show(s).container).toBeEmptyDOMElement();
});

it("starts from the supplier's city and sends it only on Confirm, with what this screen saw", async () => {
  post.mockResolvedValue({ success: true, order: {} });
  const { onDone } = show(block());
  await waitFor(() => expect(select()).toBeEnabled());
  expect(select().value).toBe('Delhi');
  expect(screen.getByText('City to confirm')).toBeInTheDocument();
  expect(post).not.toHaveBeenCalled();
  fireEvent.click(button());
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  expect(post).toHaveBeenCalledWith('/staff/work/orders/o1/ships-from', { rev: null, places: [{ itemId: 'i1', city: 'Delhi', supplierName: 'Sharma Traders' }] });
});

it('already confirmed: nothing to send until the city is changed', async () => {
  show(block({ rev: 1, lines: [{ itemId: 'i1', settable: true, stageLabel: '', places: [place({ confirmedCity: 'Delhi' })] }] }));
  await waitFor(() => expect(select()).toBeEnabled());
  expect(button()).toBeDisabled();
  fireEvent.change(select(), { target: { value: 'mum' } });
  expect(button()).toBeDisabled(); // typing only searches
  fireEvent.keyDown(select(), { key: 'Enter' });
  expect(select().value).toBe('Mumbai');
  expect(button()).toBeEnabled();
});

it('no saved city: asks for one, and says where to save it', async () => {
  show(block({ lines: [{ itemId: 'i1', settable: true, stageLabel: '', places: [place({ suggestedCity: '' })] }] }));
  await waitFor(() => expect(select()).toBeEnabled());
  expect(select().value).toBe('');
  expect(button()).toBeDisabled();
  expect(screen.getByText(/No city saved for this supplier/)).toBeInTheDocument();
});

it('no supplier yet: says what comes first', () => {
  show(block({ lines: [{ itemId: 'i1', settable: true, stageLabel: '', places: [] }] }));
  expect(screen.getByText('Choose the supplier or our warehouse first.')).toBeInTheDocument();
});

it('other teams read it, without a button', () => {
  show(block({ canConfirm: false, lines: [{ itemId: 'i1', settable: true, stageLabel: '', places: [place({ confirmedCity: 'Delhi' })] }] }));
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.getByText('Sharma Traders: Delhi')).toBeInTheDocument();
});

it("shows the server's refusal", async () => {
  post.mockRejectedValue(Object.assign(new Error('x'), { rawData: { message: 'The supplier for Jerry Can was changed.' } }));
  show(block());
  await waitFor(() => expect(select()).toBeEnabled());
  fireEvent.click(button());
  expect(await screen.findByRole('alert')).toHaveTextContent('The supplier for Jerry Can was changed.');
});
