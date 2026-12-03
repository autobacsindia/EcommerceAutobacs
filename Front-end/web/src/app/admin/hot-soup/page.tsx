'use client';

import HotSoupPage from '@/components/hotSoup/HotSoupPage';

/** The admin heat board (every team) and the admin's own soup (`?view=mine`). */
export default function AdminHotSoupPage() {
  return <HotSoupPage admin canBoard />;
}
