import type { Metadata } from 'next';

/**
 * Browser tab / bookmark name for /support — it showed the generic site title.
 * Private page (robots.ts disallows it, never in the sitemap), so a fixed
 * title and noindex here rather than the PageSeo system — same as /login.
 */
export const metadata: Metadata = {
  title: 'My support requests',
  robots: { index: false, follow: true },
};

/** The page names our hours, which change by date. */
export const revalidate = 300;

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
