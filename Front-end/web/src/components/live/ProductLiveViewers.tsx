'use client';

import { useEffect } from 'react';
import { useLiveProductCount, viewProduct } from '@/lib/live/liveCounts';
import LivePill, { people } from './LivePill';

/**
 * "3 people viewing this now" on a product page. Also what tells the live count which
 * product is open. Renders nothing until there is a real number worth showing.
 *
 * Place it absolutely inside a positioned box: it comes and goes, and must not move
 * the price or the buy buttons.
 */
export default function ProductLiveViewers({ productId, className }: { productId: string; className?: string }) {
  const count = useLiveProductCount(productId);
  useEffect(() => viewProduct(productId), [productId]);
  if (count === null) return null;
  return <LivePill testId="live-product" className={className}><strong className="font-bold">{people(count)}</strong> viewing this now</LivePill>;
}
