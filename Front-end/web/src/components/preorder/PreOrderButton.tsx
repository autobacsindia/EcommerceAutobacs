'use client';

import Link from 'next/link';
import { useFeature } from '@/lib/features/useFeature';
import { PREORDER_FLAG, WEBSITE_BOOKING } from '@/lib/preorder/preOrderSwitch';

type PreOrderProduct = { slug?: string; preOrder?: { enabled?: boolean } | null };

/** Can this product be pre-ordered now: the switch is on AND staff marked it. */
export function usePreOrderOpen(product: PreOrderProduct): boolean {
  const on = useFeature('storefront', PREORDER_FLAG, false);
  return on && WEBSITE_BOOKING.open && !!product.preOrder?.enabled && !!product.slug;
}

/** "Pre-order" on the product page. */
export default function PreOrderButton({ product, variantId = null }: {
  product: PreOrderProduct;
  variantId?: string | null;
}) {
  if (!usePreOrderOpen(product)) return null;
  return (
    <Link
      href={`/pre-order/${product.slug}${variantId ? `?variant=${variantId}` : ''}`}
      className="block rounded-full bg-gold px-6 py-4 text-center font-display font-bold text-white transition-opacity hover:opacity-90"
    >
      Pre-order with a 50% token
    </Link>
  );
}
