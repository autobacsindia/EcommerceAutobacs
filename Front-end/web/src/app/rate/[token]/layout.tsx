import type { Metadata } from 'next';

/**
 * A signed, personal "rate our team" link sent to one customer — never a search result. The page is a client component, so its metadata lives here.
 */
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function RateLinkLayout({ children }: { children: React.ReactNode }) {
  return children;
}
