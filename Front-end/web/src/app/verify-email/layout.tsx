import type { Metadata } from 'next';

/**
 * Browser tab / bookmark name for /verify-email — it showed the generic site title.
 * Private page (robots.ts disallows it, never in the sitemap), so a fixed
 * title and noindex here rather than the PageSeo system — same as /login.
 */
export const metadata: Metadata = {
  title: 'Verify your email',
  robots: { index: false, follow: true },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
