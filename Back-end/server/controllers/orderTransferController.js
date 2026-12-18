/**
 * "Transfer to another order" — HTTP layer only. The rules and the money live in
 * services/orderTransferService.js. Admin only (the routes add `admin`; the service
 * checks again).
 */
import orderRepository from '../repositories/orderRepository.js';
import AppError from '../utils/AppError.js';
import {
  transferOptions, transferToOrder, undoTransfer, transferView,
} from '../services/orderTransferService.js';

/** GET /orders/:id/transfers — transfers on this order and its balance. */
export const getTransfers = async (req, res) => {
  const order = await orderRepository.findById(req.params.id);
  if (!order) throw new AppError('Order not found', 404);
  res.json({ success: true, ...transferView(order) });
};

/** GET /orders/:id/transfer-options — what can move, and the customer's unpaid orders. */
export const getTransferOptions = async (req, res) => {
  res.json({ success: true, ...(await transferOptions(req.user, req.params.id)) });
};

/** POST /orders/:id/transfer — move refund-due money to another order. */
export const postTransfer = async (req, res) => {
  const result = await transferToOrder(req.user, req.params.id, req.body || {}, req);
  const amount = result.transfer.amount.toLocaleString('en-IN', { minimumFractionDigits: 2 });
  res.json({
    success: true,
    ...result,
    message: result.alreadyDone
      ? 'This transfer was already made.'
      : `Moved ₹${amount} to order ${result.toNumber}.${result.targetPaid ? ` Order ${result.toNumber} is now paid in full.` : ''}`,
  });
};

/** POST /orders/:id/transfers/:transferId/undo */
export const postUndoTransfer = async (req, res) => {
  const result = await undoTransfer(req.user, req.params.id, req.params.transferId, req.body || {}, req);
  res.json({
    success: true,
    ...result,
    message: result.alreadyDone ? 'This transfer was already undone.' : `Undone. ₹${result.amount.toLocaleString('en-IN')} is refund due on order ${result.fromNumber} again.`,
  });
};
