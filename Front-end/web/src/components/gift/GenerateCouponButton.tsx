'use client';

import { useEffect, useState } from 'react';
import { Gift } from 'lucide-react';
import type { HomeCouponOffer } from '@/lib/homeCoupon';
import { qrPath } from '@/lib/giftOffer';

const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * The home banner's way to the coupon page. In the server HTML, so nothing moves when the
 * page loads; it also goes by itself at the end time on a page left open or cached.
 *
 * A plain link through /q/<slug>, not next/link: that address counts the visit, and
 * next/link would open it in advance for everyone who only sees the button.
 */
export default function GenerateCouponButton({ offer, className }: { offer?: HomeCouponOffer | null; className: string }) {
  const [over, setOver] = useState(false);
  const endsAt = offer?.endsAt;

  useEffect(() => {
    if (!endsAt) return;
    const left = Date.parse(endsAt) - Date.now();
    setOver(left <= 0);
    if (left <= 0 || left > MAX_TIMER_MS) return;
    const t = setTimeout(() => setOver(true), left);
    return () => clearTimeout(t);
  }, [endsAt]);

  if (!offer || over) return null;
  return (
    <a href={qrPath(offer.slug, 'home')} rel="nofollow" className={className} data-testid="generate-coupon">
      <Gift width={20} height={20} aria-hidden /> Generate coupon
    </a>
  );
}
