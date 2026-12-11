import JsonLd from '@/components/seo/JsonLd';
import { companyPageJsonLd, pageText } from '@/lib/jsonLd';
import { generateMetadata } from './page';

/**
 * Structured data for /about-us: an AboutPage whose mainEntity is the site-wide
 * store (`#organization`, defined once by the root layout). The page used to
 * carry its own inline Organization, so Google saw the company twice.
 *
 * name/description come from the page's own generateMetadata (buildPageMetadata,
 * admin override → fallback); its PageSeo fetch is the same cached request the
 * metadata makes, so this adds no API call.
 */
export default async function AboutUsLayout({ children }: { children: React.ReactNode }) {
  const jsonLd = companyPageJsonLd('AboutPage', '/about-us', 'About Us', pageText(await generateMetadata()));
  return (
    <>
      <JsonLd data={jsonLd} />
      {children}
    </>
  );
}
