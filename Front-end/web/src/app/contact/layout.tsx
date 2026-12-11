import type { Metadata } from 'next';
import JsonLd from '@/components/seo/JsonLd';
import { buildPageMetadata } from '@/lib/pageSeo';
import { companyPageJsonLd, pageText } from '@/lib/jsonLd';

// The contact page itself is a client component, so its SEO metadata is
// provided here in a server layout (admin-managed via /admin/seo).
export const generateMetadata = (): Promise<Metadata> =>
  buildPageMetadata('/contact', {
    title: 'Contact Us',
    description: 'Get in touch with Autobacs India — sales, support, and store enquiries.',
  });

/**
 * Also renders the page's structured data: a ContactPage about the site-wide
 * store, whose phone/email live once in the root layout's #organization. Same
 * metadata as above (one cached PageSeo request), so the two cannot disagree.
 */
export default async function ContactLayout({ children }: { children: React.ReactNode }) {
  const jsonLd = companyPageJsonLd('ContactPage', '/contact', 'Contact Us', pageText(await generateMetadata()));
  return (
    <>
      <JsonLd data={jsonLd} />
      {children}
    </>
  );
}
