import { permanentRedirect } from 'next/navigation';
import { modelRedirectTarget } from '@/lib/modelRedirect';

/**
 * /model/<slug>/page/<n> — retired with /model/<slug> (see the note there).
 * A real vehicle keeps its page number: /vehicles/<make>/<model>/page/<n>. A
 * page past the end is that route's own 404, in the same hop as before. A dead
 * slug goes where /model/<slug> would send it (the page number meant nothing there).
 */
export default async function Page({ params }: { params: Promise<{ slug: string; page: string }> }) {
  const { slug, page } = await params;
  const pageNumber = Math.max(1, parseInt(page, 10) || 1);
  permanentRedirect(await modelRedirectTarget(slug, pageNumber));
}
