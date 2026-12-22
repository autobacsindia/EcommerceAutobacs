import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { fetchEntityOrNull, getServerApiBase, internalApiHeaders } from '@/lib/server-api';
import { resolveSeo } from '@/lib/seo';
import { SITE_URL } from '@/lib/siteUrl';
import { cleanSource, giftPath, isGiftSlug, type GiftOffer } from '@/lib/giftOffer';
import GiftLanding from '@/components/gift/GiftLanding';

/**
 * /gift/<campaign> is the page behind a campaign's QR code.
 *
 * Never indexed: people should arrive from our own posts. It is NOT disallowed in
 * robots.ts, because WhatsApp, Instagram and Facebook obey that file and would then show
 * no preview when the link is shared; it is simply absent from the sitemap. Rendered per
 * request, since a campaign opens and closes by the clock.
 */
export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ s?: string | string[] }> };

const loadOffer = (slug: string) =>
  fetchEntityOrNull<GiftOffer>(
    `${getServerApiBase()}/qr-offers/${slug}`,
    (body) => (body as { offer?: GiftOffer })?.offer ?? null,
    { headers: internalApiHeaders(), cache: 'no-store' },
  );

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const seo = resolveSeo({ noindex: true }, {
    title: 'Your gift card is waiting',
    description: 'Tell us your name and get a personal Autobacs India gift coupon, made for you in a few seconds.',
    url: `${SITE_URL}${giftPath(slug)}`,
  });
  return {
    title: seo.title,
    description: seo.description,
    robots: seo.robots,
    alternates: { canonical: seo.canonical },
    openGraph: { title: 'Your gift card is waiting', description: seo.description, images: seo.ogImage ? [seo.ogImage] : undefined },
  };
}

export default async function GiftPage({ params, searchParams }: Props) {
  const { slug } = await params;
  if (!isGiftSlug(slug)) notFound();
  const offer = await loadOffer(slug);
  if (!offer) notFound();
  return <GiftLanding offer={offer} source={cleanSource((await searchParams).s)} />;
}
