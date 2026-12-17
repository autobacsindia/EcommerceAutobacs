'use client';

import { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import apiClient from '@/lib/api';
import { API_ENDPOINTS } from '@/lib/constants';
import { formatLongDateIST } from '@/lib/datetime';

/**
 * "Transfer to another order" — move money this order owes back as a refund to another
 * unpaid order of the SAME customer, instead of refunding it.
 *
 * Every figure here is the server's (GET …/transfer-options); the amount box is only a
 * request the server re-checks against what this order owes and what the other order
 * has left to pay. Each opened form carries one `clientKey`, so a double click or a
 * retried request makes one transfer, never two. Nothing is sent to Razorpay.
 */

export interface TransferTarget {
  id: string;
  number: string;
  createdAt: string;
  total: number;
  movedIn: number;
  room: number;
  items: string[];
  fullOnly: boolean;
  problem: string;
}

interface Options { movable: number; targets: TransferTarget[] }

interface Props {
  orderId: string;
  open: boolean;
  onClose: () => void;
  onDone: () => void;
}

const rupees = (n: number) =>
  `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto
  ? crypto.randomUUID()
  : `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`);
const serverMessage = (e: unknown, fallback: string) =>
  (e as { rawData?: { message?: string } })?.rawData?.message || (e instanceof Error && e.message) || fallback;

export default function TransferToOrderDialog({ orderId, open, onClose, onDone }: Props) {
  const [options, setOptions] = useState<Options | null>(null);
  const [loadError, setLoadError] = useState('');
  const [targetId, setTargetId] = useState('');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [clientKey, setClientKey] = useState(newKey);

  useEffect(() => {
    if (!open) return;
    setOptions(null); setLoadError(''); setTargetId(''); setAmount(''); setReason(''); setNote('');
    setClientKey(newKey());
    apiClient.get<Options>(API_ENDPOINTS.ORDER_TRANSFER_OPTIONS(orderId))
      .then((res) => setOptions({ movable: res.movable || 0, targets: res.targets || [] }))
      .catch((e) => setLoadError(serverMessage(e, 'Could not load this customer\'s orders.')));
  }, [open, orderId]);

  const target = useMemo(() => options?.targets.find((t) => t.id === targetId) || null, [options, targetId]);
  const maxForTarget = target && options ? Math.min(options.movable, target.room) : 0;

  const pick = (t: TransferTarget) => {
    setTargetId(t.id);
    if (options) setAmount(String(Math.min(options.movable, t.room)));
  };

  if (!open) return null;

  const amountNum = Number(amount);
  const amountOk = Number.isFinite(amountNum) && amountNum > 0 && target != null && amountNum <= maxForTarget + 1e-9;
  const leavesBalance = target != null && amountOk && amountNum < target.room - 1e-9;
  const balanceProblem = leavesBalance && target?.fullOnly;
  const canSubmit = !busy && target != null && !target.problem && amountOk && !balanceProblem && reason.trim().length >= 3;

  const submit = async () => {
    if (!target || !canSubmit) return;
    const stays = (options?.movable || 0) - amountNum;
    const msg = `Move ${rupees(amountNum)} from this order to order ${target.number}?\n\n`
      + `No money goes back to the customer. Order ${target.number} will show ${rupees(amountNum)} as paid`
      + `${leavesBalance ? ` and ${rupees(target.room - amountNum)} still to pay` : ' and be paid in full'}.`
      + `${stays > 0.005 ? `\n${rupees(stays)} stays as refund due on this order.` : ''}`;
    if (!window.confirm(msg)) return;
    setBusy(true);
    try {
      const res = await apiClient.post<{ message?: string }>(API_ENDPOINTS.ORDER_TRANSFER(orderId), {
        targetOrderId: target.id, amount: amountNum, reason: reason.trim(), note: note.trim(), clientKey,
      });
      toast.success(res.message || 'Money moved.');
      onDone();
      onClose();
    } catch (e) {
      // The same key is kept: pressing again retries the SAME transfer, never a second one.
      toast.error(serverMessage(e, 'Could not move the money. Nothing was changed.'), { duration: 10000 });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="transfer-title">
      <div className="w-full max-w-lg rounded-lg bg-white p-6 shadow-xl max-h-[90vh] overflow-y-auto">
        <h2 id="transfer-title" className="text-lg font-semibold text-gray-900">Transfer to another order</h2>
        <p className="mt-1 text-sm text-gray-600">
          Use the money the customer paid on this order for another of their orders, instead of refunding it.
          Nothing is sent to Razorpay or the bank.
        </p>

        {loadError && <p className="mt-4 text-sm text-red-600">{loadError}</p>}
        {!options && !loadError && <p className="mt-4 text-sm text-gray-500">Loading…</p>}

        {options && (
          <div className="mt-4 space-y-4">
            <p className="text-sm text-gray-700">
              Can be moved: <span className="font-semibold" data-testid="transfer-movable">{rupees(options.movable)}</span>
            </p>

            <fieldset>
              <legend className="block text-sm font-medium text-gray-700">Move it to which order?</legend>
              {options.targets.length === 0 ? (
                <p className="mt-2 text-sm text-gray-500">
                  This customer has no unpaid order. Create the new order first (unpaid), then come back here.
                </p>
              ) : (
                <ul className="mt-2 space-y-2">
                  {options.targets.map((t) => (
                    <li key={t.id}>
                      <label className={`flex gap-3 rounded-md border p-3 text-sm ${t.problem ? 'border-gray-200 bg-gray-50 text-gray-400' : targetId === t.id ? 'border-blue-500 bg-blue-50' : 'border-gray-200 cursor-pointer'}`}>
                        <input
                          type="radio"
                          name="transfer-target"
                          value={t.id}
                          checked={targetId === t.id}
                          disabled={Boolean(t.problem)}
                          onChange={() => pick(t)}
                          className="mt-1"
                        />
                        <span className="flex-1">
                          <span className="font-medium text-gray-900">Order {t.number}</span>
                          <span className="text-gray-500"> · {formatLongDateIST(t.createdAt)} · total {rupees(t.total)}</span>
                          {t.items.length > 0 && <span className="block text-xs text-gray-500">{t.items.join(', ')}</span>}
                          <span className="block text-xs text-gray-600">
                            Still to pay: {rupees(t.room)}{t.movedIn > 0 ? ` (already ${rupees(t.movedIn)} moved in)` : ''}
                          </span>
                          {t.problem && <span className="block text-xs text-red-600">{t.problem}</span>}
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </fieldset>

            {target && (
              <>
                <div>
                  <label htmlFor="transfer-amount" className="block text-sm font-medium text-gray-700">Amount (₹)</label>
                  <input
                    id="transfer-amount"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
                  />
                  <p className="mt-1 text-xs text-gray-500">At most {rupees(maxForTarget)}.</p>
                  {amount !== '' && !amountOk && (
                    <p className="mt-1 text-xs text-red-600">Enter an amount above ₹0 and up to {rupees(maxForTarget)}.</p>
                  )}
                  {balanceProblem && (
                    <p className="mt-1 text-xs text-red-600">
                      Order {target.number} is not a GTM order, so its balance cannot be asked for by payment link.
                      Move its full {rupees(target.room)}, or choose another order.
                    </p>
                  )}
                </div>
                <div>
                  <label htmlFor="transfer-reason" className="block text-sm font-medium text-gray-700">Reason</label>
                  <input
                    id="transfer-reason"
                    value={reason}
                    maxLength={300}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder="e.g. Customer changed to a costlier product"
                    className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="transfer-note" className="block text-sm font-medium text-gray-700">Note (optional)</label>
                  <textarea
                    id="transfer-note"
                    value={note}
                    maxLength={1000}
                    rows={2}
                    onChange={(e) => setNote(e.target.value)}
                    className="mt-1 w-full rounded-md border border-gray-300 px-3 py-2 text-sm"
                  />
                </div>
              </>
            )}
          </div>
        )}

        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="px-4 py-2 text-sm rounded-md border border-gray-300 text-gray-700">
            Cancel
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={!canSubmit}
            className="px-4 py-2 text-sm rounded-md bg-blue-600 text-white font-medium disabled:opacity-50"
          >
            {busy ? 'Moving…' : amountOk ? `Move ${rupees(amountNum)}` : 'Move money'}
          </button>
        </div>
      </div>
    </div>
  );
}
