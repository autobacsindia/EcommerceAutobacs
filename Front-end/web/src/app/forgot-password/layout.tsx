import type { Metadata } from 'next';

/**
 * Browser tab / bookmark name for /forgot-password — it showed the generic site title.
 * Private page (robots.ts disallows it, never in the sitemap), so a fixed
 * title and noindex here rather than the PageSeo system — same as /login.
 */
export const metadata: Metadata = {
  title: 'Forgot password',
  robots: { index: false, follow: true },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
