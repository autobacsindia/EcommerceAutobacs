'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import toast from 'react-hot-toast';
import apiClient from '@/lib/api';
import { API_ENDPOINTS } from '@/lib/constants';
import { formatLongDateIST } from '@/lib/datetime';

/**
 * Money moved between this order and others ("Transfer to another order"), on BOTH
 * orders' pages: "Moved ₹X to order B" on the one it left, "Paid from order A: ₹X" and
 * the balance still to pay on the one it went to. Undo is offered only where the
 * server says it is possible (the order receiving the money is still unpaid); the
 * server checks again.
 */

export interface OrderTransfer {
  transferId: string;
  direction: 'out' | 'in';
  otherOrderId: string;
  otherOrderNumber: string;
  amount: number;
  reason: string;
  note: string;
  status: 'active' | 'undone';
  createdAt: string;
  createdByName: string;
  undoneAt: string | null;
  undoneByName: string;
  undoReason: string;
}

interface View {
  transfers: OrderTransfer[];
  movedIn: number;
  balanceDue: number;
  canUndo: Record<string, boolean>;
}

const rupees = (n: number) =>
  `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const serverMessage = (e: unknown, fallback: string) =>
  (e as { rawData?: { message?: string } })?.rawData?.message || (e instanceof Error && e.message) || fallback;

interface Props {
  orderId: string;
  orderTotal: number;
  paymentStatus?: string;
  refreshKey?: number;
  onChanged?: () => void;
}

export default function OrderTransfers({ orderId, orderTotal, paymentStatus, refreshKey = 0, onChanged }: Props) {
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await apiClient.get<View>(API_ENDPOINTS.ORDER_TRANSFERS(orderId));
      setView({ transfers: res.transfers || [], movedIn: res.movedIn || 0, balanceDue: res.balanceDue || 0, canUndo: res.canUndo || {} });
    } catch {
      setView(null); // the rest of the page still works
    }
  }, [orderId]);

  useEffect(() => { load(); }, [load, refreshKey]);

  if (!view || view.transfers.length === 0) return null;

  // Undo works from either side; the order that RECEIVED the money decides (it must be unpaid).
  const undoable = (t: OrderTransfer) => t.status === 'active'
    && (t.direction === 'in' ? view.canUndo[t.transferId] : true);

  const undo = async (t: OrderTransfer) => {
    const reason = window.prompt(
      `Undo moving ${rupees(t.amount)} ${t.direction === 'out' ? `to order ${t.otherOrderNumber}` : `from order ${t.otherOrderNumber}`}?\n`
      + 'The money becomes refund due on the order it came from again. Why?',
    );
    if (reason == null) return;
    if (reason.trim().length < 3) { toast.error('Write why the transfer is being undone.'); return; }
    setBusy(t.transferId);
    try {
      const res = await apiClient.post<{ message?: string }>(API_ENDPOINTS.ORDER_TRANSFER_UNDO(orderId, t.transferId), { reason: reason.trim() });
      toast.success(res.message || 'Transfer undone.');
    } catch (e) {
      toast.error(serverMessage(e, 'Could not undo the transfer.'), { duration: 10000 });
    } finally {
      setBusy('');
      await load();
      onChanged?.();
    }
  };

  return (
    <div className="mt-4 p-4 border border-gray-200 rounded-md" data-testid="order-transfers">
      <h3 className="text-sm font-semibold text-gray-900 mb-2">Money moved between orders</h3>

      {view.movedIn > 0 && (
        <ul className="text-sm text-gray-700 mb-3 space-y-0.5">
          <li>Order total: <span className="font-medium">{rupees(orderTotal)}</span></li>
          <li>Paid from other orders: <span className="font-medium">{rupees(view.movedIn)}</span></li>
          {paymentStatus !== 'paid' && (
            <li>Still to pay: <span className="font-semibold">{rupees(view.balanceDue)}</span></li>
          )}
        </ul>
      )}

      <ul className="space-y-2">
        {view.transfers.map((t) => (
          <li key={`${t.direction}-${t.transferId}`} className={`text-sm rounded-md p-2 ${t.status === 'undone' ? 'bg-gray-50 text-gray-500' : 'bg-blue-50 text-gray-800'}`}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className={t.status === 'undone' ? 'line-through' : ''}>
                  {t.direction === 'out' ? 'Moved ' : 'Paid from order '}
                  {t.direction === 'out' ? <span className="font-medium">{rupees(t.amount)}</span> : (
                    <Link href={`/admin/orders/${t.otherOrderId}`} className="text-blue-700 underline">{t.otherOrderNumber}</Link>
                  )}
                  {t.direction === 'out' ? ' to order ' : ': '}
                  {t.direction === 'out' ? (
                    <Link href={`/admin/orders/${t.otherOrderId}`} className="text-blue-700 underline">{t.otherOrderNumber}</Link>
                  ) : <span className="font-medium">{rupees(t.amount)}</span>}
                </span>
                <span className="block text-xs text-gray-500">
                  {formatLongDateIST(t.createdAt)}{t.createdByName ? ` · by ${t.createdByName}` : ''} · {t.reason}
                  {t.note ? ` · ${t.note}` : ''}
                </span>
                {t.status === 'undone' && (
                  <span className="block text-xs text-gray-500">
                    Undone{t.undoneAt ? ` ${formatLongDateIST(t.undoneAt)}` : ''}{t.undoneByName ? ` by ${t.undoneByName}` : ''}: {t.undoReason}
                  </span>
                )}
              </div>
              {undoable(t) && (
                <button
                  type="button"
                  onClick={() => undo(t)}
                  disabled={busy === t.transferId}
                  className="shrink-0 px-2 py-1 text-xs rounded border border-gray-300 text-gray-700 bg-white disabled:opacity-50"
                >
                  {busy === t.transferId ? 'Undoing…' : 'Undo'}
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
