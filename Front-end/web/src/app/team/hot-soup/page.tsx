'use client';

import { useAuth } from '@/context/AuthContext';
import HotSoupPage from '@/components/hotSoup/HotSoupPage';

/** What I hold (everyone); a team head also gets their own team's board. */
export default function TeamHotSoupPage() {
  const { user } = useAuth();
  const isHead = user?.role === 'staff' && !!user.staff?.isHead;
  return <HotSoupPage admin={false} canBoard={isHead} />;
}
