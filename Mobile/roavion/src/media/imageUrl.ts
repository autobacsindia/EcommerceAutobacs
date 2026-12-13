/**
 * Right-sized image URLs (2026-12-13).
 *
 * Measured on the live store: every product photo is a full-size PNG of about
 * 2.1–2.6 MB, so one page of 20 products downloaded ~41 MB and each photo took
 * ~1.7 s even on a fast line. The website never shows those originals: its
 * image loader (Front-end/web/src/lib/imageLoader.ts) asks the image CDN for a
 * pre-generated copy at a fixed width, which is 10–50 KB as WebP/AVIF.
 *
 * This is the same rule for the app, as a pure function:
 *
 *   https://img.autobacsindia.com/autobacs/products/abc.png
 *     → https://img.autobacsindia.com/variants/autobacs/products/abc/w384
 *
 * The CDN picks WebP or AVIF from the request's Accept header. Legacy
 * Cloudinary URLs get the equivalent on-the-fly transform. Anything else is
 * returned untouched. A copy that does not exist answers 404, so callers keep
 * the original URL as a fallback (see `useSizedImage`).
 *
 * ⚠ LADDER and the key shape MUST match Back-end/server/services/storage/
 *   variants.js and the website's imageLoader.ts — a drift 404s every image
 *   (the fallback then quietly serves the 2 MB originals again).
 */

/** Mirrors LADDER in services/storage/variants.js. */
export const LADDER = [128, 256, 384, 640, 960, 1280, 1920] as const;

/** Mirrors VARIANT_PREFIX in services/storage/variants.js. */
export const VARIANT_PREFIX = 'variants';

/** The image CDN's host. Public, but overridable per build like the API URL. */
export const IMAGE_HOST = (() => {
  const base = process.env.EXPO_PUBLIC_IMAGE_BASE_URL || 'https://img.autobacsindia.com';
  try {
    return new URL(base).host;
  } catch {
    return 'img.autobacsindia.com';
  }
})();

/** Smallest rung that still covers the requested pixel width (rounds UP, never blurry). */
export function pickWidth(px: number): number {
  const w = Number(px);
  if (!Number.isFinite(w) || w <= 0) return LADDER[0];
  return LADDER.find((rung) => rung >= w) ?? LADDER[LADDER.length - 1];
}

/**
 * URL of a copy at least `px` pixels wide, or the original when it cannot be
 * resized. Total by contract: it never throws (it runs inside render).
 */
export function sizedImageUrl(src: string | null | undefined, px: number, host: string = IMAGE_HOST): string {
  if (typeof src !== 'string' || !src) return '';
  let url: URL;
  try {
    url = new URL(src);
  } catch {
    return src;
  }

  if (url.host === host) {
    const path = url.pathname.replace(/^\/+/, '');
    // Already a variant, or nothing to resize.
    if (!path || path.startsWith(`${VARIANT_PREFIX}/`)) return src;
    const base = path.replace(/\.[a-z0-9]+$/i, '');
    if (!base) return src;
    return `${url.origin}/${VARIANT_PREFIX}/${base}/w${pickWidth(px)}`;
  }

  // Legacy Cloudinary: insert the transform right after /upload/, once.
  if (url.host === 'res.cloudinary.com' && url.pathname.includes('/image/upload/')) {
    const [head, tail] = url.pathname.split('/image/upload/');
    if (/^(?:[a-z]{1,3}_[^/]+,?)+\//.test(tail)) return src; // already transformed
    return `${url.origin}${head}/image/upload/f_auto,q_auto,c_limit,w_${pickWidth(px)}/${tail}${url.search}`;
  }

  return src;
}
