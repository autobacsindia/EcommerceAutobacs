import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { fetchEntityOrNull, getServerApiBase, internalApiHeaders } from '@/lib/server-api';
import { isPreOrderOn, WEBSITE_BOOKING } from '@/lib/preorder/preOrderSwitch';
import BookingForm from './BookingForm';

export const dynamic = 'force-dynamic';

/** A step in buying, like checkout: never indexed, never in the sitemap. */
export const metadata: Metadata = { title: 'Pre-order', robots: { index: false, follow: false } };

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ variant?: string }>;
}

export default async function PreOrderPage({ params, searchParams }: Props) {
  if (!WEBSITE_BOOKING.open || !(await isPreOrderOn())) notFound();
  const [{ slug }, { variant }] = await Promise.all([params, searchParams]);
  const product = await fetchEntityOrNull<{ _id: string }>(
    `${getServerApiBase()}/products/slug/${encodeURIComponent(slug)}`,
    (body) => (body as { product?: { _id: string } })?.product ?? null,
    { headers: internalApiHeaders(), next: { revalidate: 900, tags: [`product:${slug}`] } },
  );
  if (!product) notFound();
  // Whether it can be pre-ordered, and at what price, is the server's quote to answer.
  return <BookingForm productId={product._id} variantId={variant ?? null} slug={slug} />;
}
