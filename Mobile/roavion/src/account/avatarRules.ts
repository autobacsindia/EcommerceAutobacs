/**
 * Profile photo checks, the same limits the server enforces on POST
 * /profile/avatar (middleware/uploadMiddleware.js): JPG, PNG or WebP, at most
 * 3 MB and 4000 px a side. Checked on the phone first so a customer is told
 * straight away instead of after uploading a big file on mobile data.
 */

export const AVATAR_MAX_BYTES = 3 * 1024 * 1024;
export const AVATAR_MAX_SIDE = 4000;
const ALLOWED = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];

export interface PickedImage {
  uri: string;
  mimeType?: string | null;
  fileName?: string | null;
  fileSize?: number | null;
  width?: number;
  height?: number;
}

/** The image type, from the picker's mime type or else the file name. '' when unknown. */
export function avatarMime(a: PickedImage): string {
  const m = (a.mimeType ?? '').toLowerCase();
  if (m) return m === 'image/jpg' ? 'image/jpeg' : m;
  const name = (a.fileName || a.uri || '').toLowerCase().split('?')[0];
  if (/\.jpe?g$/.test(name)) return 'image/jpeg';
  if (/\.png$/.test(name)) return 'image/png';
  if (/\.webp$/.test(name)) return 'image/webp';
  return '';
}

/** Why this photo cannot be used, or '' when it can. */
export function avatarProblem(a: PickedImage): string {
  const mime = avatarMime(a);
  if (!ALLOWED.includes(mime)) return 'Please choose a JPG, PNG or WebP photo.';
  if (a.fileSize && a.fileSize > AVATAR_MAX_BYTES) return 'That photo is larger than 3 MB. Please choose a smaller one.';
  if ((a.width ?? 0) > AVATAR_MAX_SIDE || (a.height ?? 0) > AVATAR_MAX_SIDE) {
    return `That photo is too large (max ${AVATAR_MAX_SIDE}×${AVATAR_MAX_SIDE} pixels). Please crop it or choose another.`;
  }
  return '';
}

/** The file name sent with the upload (extension matches the type). */
export function avatarFileName(a: PickedImage): string {
  const ext = { 'image/png': 'png', 'image/webp': 'webp' }[avatarMime(a)] ?? 'jpg';
  return `avatar.${ext}`;
}
