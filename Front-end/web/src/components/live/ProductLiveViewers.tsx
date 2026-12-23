'use client';

import { useEffect } from 'react';
import { useLiveProductCount, useProductViewers, viewProduct } from '@/lib/live/liveCounts';
import LivePill, { people } from './LivePill';

/**
 * "268 people viewed this in the last 28 days" on a product page, or "12 people viewing
 * this now" when there is no such figure. The server decides which may be shown. Also what tells the live count which
 * product is open. Renders nothing until there is a real number worth showing.
 *
 * Place it absolutely inside a positioned box: it comes and goes, and must not move
 * the price or the buy buttons.
 */
export default function ProductLiveViewers({ productId, className }: { productId: string; className?: string }) {
  const live = useLiveProductCount(productId);
  const viewers = useProductViewers(productId);
  const count = viewers ?? live;
  useEffect(() => viewProduct(productId), [productId]);
  if (count === null) return null;
  return <LivePill testId="live-product" className={className}><strong className="font-bold">{people(count)}</strong> {viewers === null ? 'viewing this now' : 'viewed this in the last 28 days'}</LivePill>;
}
