import type { Metadata } from 'next';

/**
 * A signed, personal "write a review" link sent to one customer — never a search result. The page is a client component, so its metadata lives here.
 */
export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function ReviewLinkLayout({ children }: { children: React.ReactNode }) {
  return children;
}
