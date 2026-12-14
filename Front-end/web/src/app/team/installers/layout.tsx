/**
 * Only the Operations team opens Installers here. The API (adminOrTeams('operations'))
 * is the real gate; this just keeps other teams off a screen that would 403.
 */
import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { fetchMe } from '../staffSession';

export default async function InstallersLayout({ children }: { children: ReactNode }) {
  const me = await fetchMe();
  if (me?.user?.staff?.team !== 'operations') redirect('/team');
  return children;
}
