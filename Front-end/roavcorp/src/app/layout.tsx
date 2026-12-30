import type { Metadata, Viewport } from 'next';
import { Inter, Sora } from 'next/font/google';
import { Footer } from '@/components/Footer';
import { Header } from '@/components/Header';
import { PRODUCTS, SITE } from '@/content/site';
import { pageMeta } from '@/lib/meta';
import './globals.css';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });
const sora = Sora({ subsets: ['latin'], variable: '--font-sora', display: 'swap', weight: ['600', '700'] });

export const metadata: Metadata = {
  metadataBase: new URL(SITE.url),
  ...pageMeta('/', null),
};

export const viewport: Viewport = { themeColor: '#0a0b0d' };

const orgJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: SITE.name,
  url: SITE.url,
  logo: `${SITE.url}/logo.png`,
  description: SITE.description,
  email: SITE.emails.general,
  telephone: SITE.phone.tel,
  address: { '@type': 'PostalAddress', addressLocality: 'Kochi', addressRegion: 'Kerala', addressCountry: 'IN' },
  parentOrganization: { '@type': 'Organization', name: SITE.parent, url: SITE.parentUrl, legalName: SITE.legalName },
  sameAs: [SITE.linkedin],
  makesOffer: PRODUCTS.map((p) => ({
    '@type': 'Offer',
    itemOffered: { '@type': 'SoftwareApplication', name: p.name, applicationCategory: 'BusinessApplication', description: p.line },
  })),
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN" className={`${inter.variable} ${sora.variable}`}>
      <body>
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-white focus:px-4 focus:py-2"
        >
          Skip to content
        </a>
        <Header />
        <main id="main">{children}</main>
        <Footer />
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(orgJsonLd) }} />
      </body>
    </html>
  );
}
