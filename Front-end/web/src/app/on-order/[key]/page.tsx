import type { Metadata } from 'next';
import OnOrderBooking from './OnOrderBooking';

/** Private: the address is the customer's key. Never indexed, and never passed on as a referrer. */
export const metadata: Metadata = {
  title: 'Your on-order booking',
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export default async function OnOrderPage({ params }: { params: Promise<{ key: string }> }) {
  return <OnOrderBooking bookingKey={(await params).key} />;
}
