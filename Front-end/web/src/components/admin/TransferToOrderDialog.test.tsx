/**
 * "Transfer to another order" popup. What matters: the server's figures are shown and
 * pre-filled (nothing priced here), a too-large amount or a missing reason cannot be
 * sent, one opened form sends one key (a retry reuses it), and a target the server
 * refused cannot be picked.
 */
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import TransferToOrderDialog from './TransferToOrderDialog';
import apiClient from '@/lib/api';
import toast from 'react-hot-toast';

jest.mock('@/lib/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
jest.mock('react-hot-toast', () => {
  const t = Object.assign(jest.fn(), { success: jest.fn(), error: jest.fn() });
  return { __esModule: true, default: t };
});

const target = (over = {}) => ({
  id: 'b1', number: '#B0000001', createdAt: '2026-12-16T10:00:00Z', total: 250000, movedIn: 0, room: 250000,
  items: ['Costlier part × 1'], fullOnly: false, problem: '', ...over,
});

const open = async (targets = [target()], movable = 185000) => {
  (apiClient.get as jest.Mock).mockResolvedValue({ movable, targets });
  const onDone = jest.fn();
  render(<TransferToOrderDialog orderId="a1" open onClose={jest.fn()} onDone={onDone} />);
  await screen.findByTestId('transfer-movable');
  return onDone;
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(window, 'confirm').mockReturnValue(true);
});

it('pre-fills the smaller of what can move and what the order still has to pay, and sends it once', async () => {
  const onDone = await open();
  fireEvent.click(screen.getByRole('radio'));
  expect(screen.getByLabelText('Amount (₹)')).toHaveValue(185000);
  const move = screen.getByRole('button', { name: /Move ₹1,85,000.00/ });
  expect(move).toBeDisabled(); // no reason yet
  fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Costlier product' } });
  (apiClient.post as jest.Mock).mockResolvedValue({ message: 'Moved' });
  fireEvent.click(move);
  await waitFor(() => expect(onDone).toHaveBeenCalled());
  expect(apiClient.post).toHaveBeenCalledTimes(1);
  const [url, body] = (apiClient.post as jest.Mock).mock.calls[0];
  expect(url).toBe('/orders/a1/transfer');
  expect(body).toMatchObject({ targetOrderId: 'b1', amount: 185000, reason: 'Costlier product' });
  expect(body.clientKey).toEqual(expect.any(String));
  expect(window.confirm).toHaveBeenCalledWith(expect.stringMatching(/₹65,000.00 still to pay/));
});

it('a retry after an error sends the SAME key', async () => {
  await open();
  fireEvent.click(screen.getByRole('radio'));
  fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Costlier product' } });
  (apiClient.post as jest.Mock).mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({});
  fireEvent.click(screen.getByRole('button', { name: /Move/ }));
  await waitFor(() => expect(toast.error).toHaveBeenCalled());
  fireEvent.click(screen.getByRole('button', { name: /Move/ }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledTimes(2));
  const keys = (apiClient.post as jest.Mock).mock.calls.map(([, b]) => b.clientKey);
  expect(keys[0]).toBe(keys[1]);
});

it('more than allowed cannot be sent', async () => {
  await open([target({ room: 150000 })]);
  fireEvent.click(screen.getByRole('radio'));
  expect(screen.getByLabelText('Amount (₹)')).toHaveValue(150000);
  fireEvent.change(screen.getByLabelText('Amount (₹)'), { target: { value: '150000.01' } });
  fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Costlier product' } });
  expect(screen.getByRole('button', { name: /Move/ })).toBeDisabled();
});

it('a part amount on an order whose balance cannot be asked for is blocked', async () => {
  await open([target({ fullOnly: true })]);
  fireEvent.click(screen.getByRole('radio'));
  fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Costlier product' } });
  expect(screen.getByText(/not a GTM order/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Move/ })).toBeDisabled();
});

it('an order the server refused cannot be picked, and says why', async () => {
  await open([target({ problem: 'A bank transfer is waiting for Accounts on that order.' })]);
  expect(screen.getByRole('radio')).toBeDisabled();
  expect(screen.getByText(/bank transfer is waiting/)).toBeInTheDocument();
});
