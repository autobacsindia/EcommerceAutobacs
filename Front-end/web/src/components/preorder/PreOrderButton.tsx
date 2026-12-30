'use client';

import Link from 'next/link';
import { useFeature } from '@/lib/features/useFeature';
import { PREORDER_FLAG } from '@/lib/preorder/preOrderSwitch';

/** "Pre-order" on the product page: only while the switch is on AND staff marked this product. */
export default function PreOrderButton({ product, variantId = null }: {
  product: { slug?: string; preOrder?: { enabled?: boolean } | null };
  variantId?: string | null;
}) {
  const on = useFeature('storefront', PREORDER_FLAG, false);
  if (!on || !product.preOrder?.enabled || !product.slug) return null;
  return (
    <Link
      href={`/pre-order/${product.slug}${variantId ? `?variant=${variantId}` : ''}`}
      className="block rounded-full bg-gold px-6 py-4 text-center font-display font-bold text-white transition-opacity hover:opacity-90"
    >
      Pre-order with a 40% token
    </Link>
  );
}
