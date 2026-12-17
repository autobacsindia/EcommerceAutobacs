import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import OrderTransfers from './OrderTransfers';
import apiClient from '@/lib/api';

jest.mock('@/lib/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
jest.mock('react-hot-toast', () => {
  const t = Object.assign(jest.fn(), { success: jest.fn(), error: jest.fn() });
  return { __esModule: true, default: t };
});

const tr = (over = {}) => ({
  transferId: 't1', direction: 'in', otherOrderId: 'a1', otherOrderNumber: '#A0000001', amount: 185000,
  reason: 'Costlier product', note: '', status: 'active', createdAt: '2026-12-17T10:00:00Z', createdByName: 'Owner',
  undoneAt: null, undoneByName: '', undoReason: '', ...over,
});

beforeEach(() => jest.clearAllMocks());

it('order B shows the money paid from order A and the balance still to pay', async () => {
  (apiClient.get as jest.Mock).mockResolvedValue({ transfers: [tr()], movedIn: 185000, balanceDue: 65000, canUndo: { t1: true } });
  render(<OrderTransfers orderId="b1" orderTotal={250000} paymentStatus="pending" />);
  expect(await screen.findByText('₹65,000.00')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: '#A0000001' })).toHaveAttribute('href', '/admin/orders/a1');
});

it('undo asks why and posts once', async () => {
  (apiClient.get as jest.Mock).mockResolvedValue({ transfers: [tr()], movedIn: 185000, balanceDue: 65000, canUndo: { t1: true } });
  jest.spyOn(window, 'prompt').mockReturnValue('Wrong order');
  (apiClient.post as jest.Mock).mockResolvedValue({ message: 'Undone' });
  render(<OrderTransfers orderId="b1" orderTotal={250000} paymentStatus="pending" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith('/orders/b1/transfers/t1/undo', { reason: 'Wrong order' }));
});

it('no undo on a paid order B; nothing shown when there are no transfers', async () => {
  (apiClient.get as jest.Mock).mockResolvedValue({ transfers: [tr()], movedIn: 185000, balanceDue: 0, canUndo: { t1: false } });
  const { unmount } = render(<OrderTransfers orderId="b1" orderTotal={250000} paymentStatus="paid" />);
  await screen.findByTestId('order-transfers');
  expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  unmount();
  (apiClient.get as jest.Mock).mockResolvedValue({ transfers: [], movedIn: 0, balanceDue: 0, canUndo: {} });
  const { container } = render(<OrderTransfers orderId="b2" orderTotal={1000} />);
  await waitFor(() => expect(apiClient.get).toHaveBeenCalledTimes(2));
  expect(container).toBeEmptyDOMElement();
});
