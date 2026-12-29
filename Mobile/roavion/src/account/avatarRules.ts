/**
 * Profile photo rules. Whatever the customer picks (a 12 MB camera photo, an
 * iPhone HEIC, a PNG screenshot), the phone turns it into one small square-ish
 * JPEG before sending (src/account/avatarImage.ts). So nobody is told to "choose
 * a smaller photo", and the server's limits (JPG/PNG/WebP, 3 MB, 4000 px:
 * middleware/uploadMiddleware.js) are always met.
 */

/** The biggest side we send. The app shows it at 96 pt, the website smaller. */
export const AVATAR_SIDE = 800;
export const AVATAR_QUALITY = 0.8;
export const AVATAR_FILE = { name: 'avatar.jpg', type: 'image/jpeg' } as const;

/** How to shrink a photo of this size, or null when it is already small enough. */
export function avatarResize(width?: number, height?: number): { width: number } | { height: number } | null {
  const w = width ?? 0;
  const h = height ?? 0;
  // Size unknown: resize anyway, a camera photo is far bigger than needed.
  if (w <= 0 || h <= 0) return { width: AVATAR_SIDE };
  if (Math.max(w, h) <= AVATAR_SIDE) return null;
  return w >= h ? { width: AVATAR_SIDE } : { height: AVATAR_SIDE };
}
