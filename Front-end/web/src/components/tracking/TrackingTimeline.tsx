'use client';

import { TrackingEvent, OrderStatus } from '@/types/tracking';
import { TimelineEvent } from './TimelineEvent';
import { TimelineProgress } from './TimelineProgress';
import { formatDateIST } from '@/lib/datetime';

const NOT_YET_SHIPPED: readonly OrderStatus[] = ['awaiting_payment', 'pending', 'confirmed', 'processing'];

/**
 * What the "Estimated Delivery" box says. Never "Invalid Date" (pilot order
 * #C969B00F): a missing or bad date reads as plain words instead.
 */
export function estimatedDeliveryText(value: string | null | undefined, status: OrderStatus): string {
  if (status === 'delivered') return 'Delivered';
  const date = formatDateIST(value, '');
  if (date) return date;
  return NOT_YET_SHIPPED.includes(status) ? 'Confirmed once it ships' : 'Being confirmed with the courier';
}

interface TrackingTimelineProps {
  events: TrackingEvent[];
  currentStatus: OrderStatus;
  estimatedDelivery: string | null;
}

export function TrackingTimeline({ events, currentStatus, estimatedDelivery }: TrackingTimelineProps) {
  if (events.length === 0) {
    return (
      <div className="text-center py-12">
        <svg className="mx-auto h-16 w-16 text-ink-muted" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 13V6a2 2 0 00-2-2H6a2 2 0 00-2 2v7m16 0v5a2 2 0 01-2 2H6a2 2 0 01-2-2v-5m16 0h-2.586a1 1 0 00-.707.293l-2.414 2.414a1 1 0 01-.707.293h-3.172a1 1 0 01-.707-.293l-2.414-2.414A1 1 0 006.586 13H4" />
        </svg>
        <h3 className="mt-4 text-lg font-medium text-ink">
          {NOT_YET_SHIPPED.includes(currentStatus) ? 'Your order is being prepared' : 'Waiting for the first courier scan'}
        </h3>
        <p className="mt-2 text-ink-muted">
          {NOT_YET_SHIPPED.includes(currentStatus)
            ? 'Courier updates will show here as soon as your parcel is handed to the courier.'
            : 'Your parcel has been handed to the courier. Their scans usually show here within a day.'}
        </p>
        <p className="mt-2 text-sm text-ink-muted">
          Estimated delivery: {estimatedDeliveryText(estimatedDelivery, currentStatus)}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header with current status */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-semibold text-ink">Package Journey</h3>
          <p className="text-sm text-ink-muted mt-1">
            {events.length} {events.length === 1 ? 'update' : 'updates'}
          </p>
        </div>
        <div className="text-right">
          <p className="text-sm text-ink-muted">Estimated Delivery</p>
          <p className="text-base font-semibold text-ink">
            {estimatedDeliveryText(estimatedDelivery, currentStatus)}
          </p>
        </div>
      </div>

      {/* Progress bar */}
      <TimelineProgress currentStatus={currentStatus} />

      {/* Timeline events */}
      <div className="relative">
        {events.map((event, index) => (
          <TimelineEvent
            key={`${event.timestamp}-${index}`}
            event={event}
            isFirst={index === 0}
            isLast={index === events.length - 1}
          />
        ))}
      </div>
    </div>
  );
}
