import { NextRequest, NextResponse } from 'next/server';
import { getServerApiBase } from '@/lib/server-api';
import { applyProxyClientIp } from '@/lib/proxyClientIp';
import { cleanSource, giftPath, isGiftSlug } from '@/lib/giftOffer';

/**
 * /q/<campaign>?s=instagram is what a printed or posted QR code opens.
 *
 * The address never changes; where it leads is set on the campaign in the staff panel,
 * so a QR already on a poster can be pointed somewhere else. The backend counts the
 * visit and answers with a path on our own site. If it cannot be reached, the visitor
 * still gets the campaign's page: a missed count must never cost a customer.
 */
export const dynamic = 'force-dynamic';

const TIMEOUT_MS = 3000;
type Ctx = { params: Promise<{ slug: string }> };

const go = (req: NextRequest, path: string) =>
  NextResponse.redirect(new URL(path, req.nextUrl.origin), { status: 302, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });

export async function GET(req: NextRequest, { params }: Ctx) {
  const slug = (await params).slug.toLowerCase();
  if (!isGiftSlug(slug)) return go(req, '/');
  const source = cleanSource(req.nextUrl.searchParams.get('s'));

  try {
    // The visitor's own address and browser, so the backend limits and counts them, not Vercel.
    const headers = new Headers({ 'user-agent': req.headers.get('user-agent') ?? '' });
    for (const h of ['x-real-ip', 'x-forwarded-for']) {
      const v = req.headers.get(h);
      if (v) headers.set(h, v);
    }
    applyProxyClientIp(headers);
    const res = await fetch(`${getServerApiBase()}/qr-offers/${slug}/go${source ? `?s=${source}` : ''}`, {
      headers, cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.ok) {
      const { destination } = (await res.json()) as { destination?: string };
      const target = new URL(destination || giftPath(slug), req.nextUrl.origin);
      // Same site only, whatever the answer says.
      if (target.origin === req.nextUrl.origin) {
        if (source) target.searchParams.set('s', source);
        return go(req, `${target.pathname}${target.search}`);
      }
    }
  } catch (err) {
    console.error('[qr] visit not counted:', err instanceof Error ? err.message : err);
  }
  return go(req, giftPath(slug, source));
}

/** A HEAD request is a link checker, not a person: send it on without counting. */
export async function HEAD(req: NextRequest, { params }: Ctx) {
  const slug = (await params).slug.toLowerCase();
  return go(req, isGiftSlug(slug) ? giftPath(slug) : '/');
}
