'use client';

import { useCallback, useEffect, useState } from 'react';
import { useFestivalWindowTokens } from './FestivalThemeContext';
import SantaGiftCelebration from './SantaGiftCelebration';
import { prefersReducedMotion } from './loadEngine';

/**
 * Christmas: "Santa gave you a gift!" after a coupon the customer typed is applied.
 *
 * Money is never optimistic: the parent ARMS this with the code the customer just
 * applied, and it plays only once a quote comes back (not loading) with that same
 * code applied AND a server-computed `couponDiscount` > 0. The figure shown is that
 * server figure. A code that saves nothing, a failed apply or a re-quote that drops
 * the coupon plays nothing. Outside Christmas it renders nothing at all.
 */
export default function CouponGiftCelebration({
  armedCode,
  onDisarm,
  quotedCode,
  discount,
  loading,
  pinReady,
  format,
}: {
  /** The code the customer just applied (null = nothing to celebrate). */
  armedCode: string | null;
  onDisarm: () => void;
  /** The quote's applied coupon code (server). */
  quotedCode: string | null | undefined;
  /** The quote's coupon discount (server). */
  discount: number | null | undefined;
  loading: boolean;
  /** A valid PIN code is entered and the quote is the server's answer for it. */
  pinReady: boolean;
  format: (n: number) => string;
}) {
  const christmas = useFestivalWindowTokens()?.style === 'christmas';
  const [shown, setShown] = useState<{ code: string; amount: number } | null>(null);

  useEffect(() => {
    // PIN code first: stay armed, and play once the quote for the PIN lands.
    if (!armedCode || loading || !pinReady) return;
    if (quotedCode !== armedCode) return; // the quote for this code has not landed yet
    onDisarm();
    if (christmas && typeof discount === 'number' && discount > 0) setShown({ code: armedCode, amount: discount });
  }, [armedCode, quotedCode, discount, loading, pinReady, christmas, onDisarm]);

  const close = useCallback(() => setShown(null), []);
  if (!shown) return null;
  return (
    <SantaGiftCelebration
      rows={[{ label: 'You saved', amount: shown.amount, total: true }]}
      note={`Coupon ${shown.code} applied to your order.`}
      format={format}
      onClose={close}
      reduced={prefersReducedMotion()}
    />
  );
}
