import { notFound, permanentRedirect } from 'next/navigation';
import { modelRedirectTarget } from '@/lib/modelRedirect';

/**
 * /model/<slug> — retired 2026-12-10: one permanent redirect to the vehicle's
 * /vehicles/<make>/<model> page (rules in lib/modelRedirect.ts). Never renders.
 *
 * ⚠️ Do NOT add a loading.tsx to this segment or any ancestor: a Suspense
 * boundary above this await commits HTTP 200 before the redirect can throw.
 */
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!slug) notFound();
  permanentRedirect(await modelRedirectTarget(slug));
}
