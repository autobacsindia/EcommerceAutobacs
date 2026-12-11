import { serializeJsonLd } from '@/lib/jsonLd';

/**
 * One <script type="application/ld+json"> block. A plain server component (no
 * 'use client'), so the data is in the server HTML Google reads, not injected
 * after hydration. Renders nothing for null.
 */
export default function JsonLd({ data }: { data: unknown }) {
  if (!data) return null;
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }} />;
}
