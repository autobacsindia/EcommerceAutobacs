'use client';

import { useRef, useState } from 'react';
import { X, AlertCircle, CheckCircle } from 'lucide-react';
import apiClient from '@/lib/api';
import { API_ENDPOINTS, CANCELLATION_REASONS } from '@/lib/constants';
import { formatRupees } from '@/lib/formatRupees';
import FaqSection from '@/components/faq/FaqSection';

interface CancelOrderModalProps {
  orderId: string;
  orderNumber: string;
  totalAmount: number;
  /** True only when money was actually captured — that is when a refund follows. */
  hasPayment: boolean;
  /*
    `partial` when a parcel has already left and only the un-shipped items can go.
    Split shipments made this possible: the order sits at `shipped` from the moment its
    FIRST box is dispatched, while other items may never have been picked. Promising
    "your order will be cancelled immediately" there is wrong twice over — the parcel in
    transit still arrives, and the refund covers only what was actually cancelled.
  */
  scope?: 'full' | 'partial';
  /** How many units the cancellation would actually cover, when `scope` is partial. */
  cancellableUnits?: number;
  onClose: () => void;
  onSuccess: () => void;
}

export default function CancelOrderModal({
  orderId,
  orderNumber,
  totalAmount,
  hasPayment,
  scope = 'full',
  cancellableUnits = 0,
  onClose,
  onSuccess,
}: CancelOrderModalProps) {
  const isPartial = scope === 'partial';
  const [selectedReason, setSelectedReason] = useState('');
  const [notes, setNotes] = useState('');
  const [confirmationChecked, setConfirmationChecked] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // `isSubmitting` only disables the button after a re-render, so two quick clicks
  // could both get here. The ref closes that gap; the server refuses a second cancel
  // anyway, but the customer should never see its error after a successful cancel.
  const inFlight = useRef(false);
  const [success, setSuccess] = useState<{
    refundInitiated: boolean;
    refundAmount: number;
    refundTimeline: string | null;
    // Read off the RESPONSE, not the prop: the server decides what it actually managed
    // to cancel, and a parcel could have shipped between this page loading and submit.
    partial: boolean;
    cancelledLines: number;
  } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inFlight.current) return;
    setError(null);

    // Validation
    if (!selectedReason) {
      setError('Please select a reason for cancellation');
      return;
    }

    if (!confirmationChecked) {
      setError('Please confirm you understand this action');
      return;
    }

    if (notes.length > 500) {
      setError('Notes cannot exceed 500 characters');
      return;
    }

    try {
      inFlight.current = true;
      setIsSubmitting(true);

      const response = await apiClient.put(API_ENDPOINTS.ORDER_CANCEL(orderId), {
        reason: selectedReason,
        notes: notes.trim() || undefined,
      }) as any;

      setSuccess({
        refundInitiated: response.refundInitiated || false,
        refundAmount: response.refundAmount || 0,
        refundTimeline: response.refundTimeline || null,
        partial: Boolean(response.partial),
        cancelledLines: response.cancelledLines || 0,
      });
    } catch (err: any) {
      setError(err.message || 'Failed to cancel order. Please try again.');
    } finally {
      inFlight.current = false;
      setIsSubmitting(false);
    }
  };

  const handleClose = () => {
    if (success) {
      onSuccess();
    }
    onClose();
  };

  // Success view
  if (success) {
    return (
      <div className="fixed inset-0 bg-obsidian-deep bg-opacity-50 flex items-center justify-center p-4 z-50">
        <div className="bg-obsidian rounded-lg max-w-md w-full max-h-[90vh] overflow-y-auto">
          <div className="p-6">
            {/* Success Icon */}
            <div className="flex justify-center mb-4">
              <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center">
                <CheckCircle className="h-10 w-10 text-green-600" />
              </div>
            </div>

            {/* Success Message */}
            <h3 className="text-2xl font-bold text-center mb-2">
              {success.partial ? 'Items Cancelled' : 'Order Cancelled Successfully'}
            </h3>
            <p className="text-ink-muted text-center mb-6">
              {success.partial
                ? `We've cancelled the ${success.cancelledLines} item(s) on order ${orderNumber} that hadn't shipped yet. The rest of your order is still on its way.`
                : `Your order ${orderNumber} has been cancelled.`}
            </p>

            {/* Refund Information */}
            {success.refundInitiated && (
              <div className="bg-gold/10 border border-gold/40 rounded-lg p-4 mb-6">
                <p className="text-sm font-medium text-gold mb-2">Refund Information</p>
                <p className="text-sm text-gold">
                  A refund of {formatRupees(success.refundAmount, { exact: true })} will be processed to your original payment method 
                  {success.refundTimeline && ` within ${success.refundTimeline}`}.
                </p>
              </div>
            )}

            {!success.refundInitiated && (
              <div className="bg-obsidian-deep border border-hairline rounded-lg p-4 mb-6">
                <p className="text-sm text-ink/80">
                  {/* Paid, but this cancel started no new refund: never say nothing was charged. */}
                  {hasPayment
                    ? 'Any refund due will show on your order page.'
                    : success.partial
                    ? 'Those items have been cancelled. No charges were made for them.'
                    : 'Your order has been cancelled. No charges were made.'}
                </p>
              </div>
            )}

            {/* Action Buttons */}
            <div className="flex flex-col gap-3">
              <button
                onClick={handleClose}
                className="w-full bg-gold text-white px-4 py-3 rounded-lg hover:bg-gold font-medium transition"
              >
                View Order Details
              </button>
              <button
                onClick={() => window.location.href = '/orders'}
                className="w-full border border-hairline text-ink/80 px-4 py-3 rounded-lg hover:bg-obsidian-deep font-medium transition"
              >
                View All Orders
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Form view
  return (
    <div className="fixed inset-0 bg-obsidian-deep bg-opacity-50 flex items-center justify-center p-4 z-50">
      <div className="bg-obsidian rounded-lg max-w-2xl w-full max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between p-6 border-b sticky top-0 bg-obsidian">
          <div>
            <h3 className="text-2xl font-bold">{isPartial ? 'Cancel Remaining Items' : 'Cancel Order'}</h3>
            <p className="text-sm text-ink-muted mt-1">Order {orderNumber}</p>
          </div>
          <button
            onClick={onClose}
            className="text-ink-muted hover:text-ink-muted transition"
            disabled={isSubmitting}
          >
            <X className="h-6 w-6" />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="p-6">
          {/* Warning Message */}
          <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-4 mb-6 flex gap-3">
            <AlertCircle className="h-5 w-5 text-yellow-600 flex-shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-medium text-yellow-900">
                {isPartial
                  ? `Cancel the ${cancellableUnits} item(s) that haven't shipped yet?`
                  : 'Are you sure you want to cancel this order?'}
              </p>
              <p className="text-sm text-yellow-800 mt-1">
                {isPartial
                  ? 'This action cannot be undone. Anything already on its way will still be delivered — once it arrives you can raise a return for it.'
                  : 'This action cannot be undone. Your order will be cancelled immediately.'}
              </p>
            </div>
          </div>

          {/* Error Message */}
          {error && (
            <div className="bg-red-50 border border-red-200 rounded-lg p-4 mb-6">
              <p className="text-sm text-red-800">{error}</p>
            </div>
          )}

          {/* Reason Selection */}
          <div className="mb-6">
            <label className="block text-sm font-medium text-ink/80 mb-3">
              Reason for cancellation <span className="text-red-500">*</span>
            </label>
            <div className="space-y-2">
              {CANCELLATION_REASONS.map((reason) => (
                <label
                  key={reason.value}
                  className={`flex items-center p-4 border rounded-lg cursor-pointer transition ${
                    selectedReason === reason.value
                      ? 'border-gold bg-gold/10'
                      : 'border-hairline hover:border-hairline'
                  }`}
                >
                  <input
                    type="radio"
                    name="reason"
                    value={reason.value}
                    checked={selectedReason === reason.value}
                    onChange={(e) => setSelectedReason(e.target.value)}
                    className="h-4 w-4 text-gold focus:ring-gold"
                    disabled={isSubmitting}
                  />
                  <span className="ml-3 text-sm font-medium text-ink">{reason.label}</span>
                </label>
              ))}
            </div>
            <p className="text-xs text-ink-muted mt-2">
              Your feedback helps us improve our service
            </p>
          </div>

          {/* Additional Notes */}
          <div className="mb-6">
            <label htmlFor="notes" className="block text-sm font-medium text-ink/80 mb-2">
              Additional details (optional)
            </label>
            <textarea
              id="notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Please provide any additional information..."
              rows={4}
              maxLength={500}
              disabled={isSubmitting}
              className="w-full px-4 py-3 border border-hairline rounded-lg focus:outline-none focus:ring-2 focus:ring-gold resize-none"
            />
            <div className="flex justify-between mt-2">
              <p className="text-xs text-ink-muted">Optional - helps us understand your decision better</p>
              <p className="text-xs text-ink-muted">{notes.length}/500</p>
            </div>
          </div>

          {/* Refund Information */}
          {hasPayment && (
            <div className="bg-gold/10 border border-gold/40 rounded-lg p-4 mb-6">
              <p className="text-sm font-medium text-gold mb-2">Refund Information</p>
              <div className="space-y-1 text-sm text-gold">
                {/* A partial cancel refunds only the cancelled items, priced by the
                    server — the order total would promise money that is not coming. */}
                <p>
                  • Refund amount:{' '}
                  {isPartial ? 'the price of the cancelled items' : formatRupees(totalAmount, { exact: true })}
                </p>
                <p>• Refund method: Original payment method</p>
                <p>• Estimated timeline: 3-5 business days</p>
              </div>
            </div>
          )}

          {/* Confirmation Checkbox */}
          <div className="mb-6">
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmationChecked}
                onChange={(e) => setConfirmationChecked(e.target.checked)}
                disabled={isSubmitting}
                className="h-5 w-5 text-gold focus:ring-gold rounded mt-0.5"
              />
              <span className="text-sm text-ink/80">
                I understand this action cannot be undone and my order will be cancelled immediately.
              </span>
            </label>
          </div>

          {/* Action Buttons */}
          <div className="flex flex-col-reverse sm:flex-row gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="flex-1 px-6 py-3 border border-hairline text-ink/80 rounded-lg hover:bg-obsidian-deep font-medium transition disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Keep Order
            </button>
            <button
              type="submit"
              disabled={isSubmitting || !selectedReason || !confirmationChecked}
              className="flex-1 px-6 py-3 bg-red-600 text-white rounded-lg hover:bg-red-700 font-medium transition disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            >
              {isSubmitting ? (
                <>
                  <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-hairline"></div>
                  <span>Cancelling...</span>
                </>
              ) : (
                isPartial ? 'Cancel Remaining Items' : 'Cancel Order'
              )}
            </button>
          </div>

          <FaqSection place="cancel" inDialog className="mt-6" />
        </form>
      </div>
    </div>
  );
}
