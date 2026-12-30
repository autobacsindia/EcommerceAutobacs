/**
 * A public website image (promo banner artwork) goes straight from the phone to
 * storage — RV web's lib/cloudinaryUpload.ts. Our API only hands out a
 * short-lived signed target (POST /uploads/signature; the secret never reaches
 * the phone); the form then saves the { url, publicId, width, height } it got.
 *
 *   cloudinary  a signed multipart POST — answers with secure_url, public_id, width, height
 *   r2          one presigned PUT — the url and key are the server's own, no size comes back
 *
 * The file is the one the shared picker made (a JPEG: at most 1280 px wide, or the banner slot's own width). The
 * upload address is used once and never stored or logged.
 */
import { kindOf, uploadType, type PickedFile } from '../lib/attachments';
import { sendFile, type UploadRequest, type UploadSent } from './returnUpload';

export type ImageUploadCreds =
  | { provider?: 'cloudinary'; cloudName: string; apiKey: string; timestamp: number; folder: string; allowedFormats: string; signature: string }
  | { provider: 'r2'; folder: string; uploads: { uploadUrl: string; key: string; url: string; contentType: string }[] }
  /** The demo (EXPO_PUBLIC_WS_MOCK=1): nothing leaves the phone. */
  | { provider: 'mock' };

export type UploadedImage = { url: string; publicId: string; width: number | null; height: number | null };

export const IMAGE_UPLOAD_FAILED = 'The picture did not upload. Check your connection and try again.';
const MISCONFIGURED = 'Picture upload is misconfigured. Please tell the admin.';
const NOT_A_PHOTO = 'Choose a photo (JPG, PNG or WebP).';
const isHttps = (url: string) => /^https:\/\/[^\s/]+/i.test(url);

/** Where and how to send the picture for these credentials. Pure — tested. */
export function imageUploadRequest(creds: ImageUploadCreds, contentType: string): UploadRequest {
  if (creds.provider === 'mock') throw new Error(MISCONFIGURED);
  if (creds.provider === 'r2') {
    // One file was asked for, so exactly one target must come back — never guess between several.
    if (creds.uploads.length !== 1) throw new Error('Upload could not be prepared. Please try again.');
    const target = creds.uploads[0];
    if (!isHttps(target.uploadUrl) || !isHttps(target.url)) throw new Error(MISCONFIGURED);
    return { url: target.uploadUrl, method: 'PUT', contentType: target.contentType };
  }
  if (!/^[\w-]+$/.test(creds.cloudName || '')) throw new Error(MISCONFIGURED);
  return {
    url: `https://api.cloudinary.com/v1_1/${creds.cloudName}/image/upload`,
    method: 'POST',
    contentType,
    // Must match the signed values exactly, or the signature is refused.
    fields: { api_key: creds.apiKey, timestamp: String(creds.timestamp), folder: creds.folder, allowed_formats: creds.allowedFormats, signature: creds.signature },
  };
}

/** What the form saves, from what storage answered. Pure — tested. */
export function imageFromUpload(creds: ImageUploadCreds, sent: UploadSent): UploadedImage {
  if (sent.status < 200 || sent.status >= 300) throw new Error(IMAGE_UPLOAD_FAILED);
  if (creds.provider === 'r2') {
    const target = creds.uploads[0];
    return { url: target.url, publicId: target.key, width: null, height: null };
  }
  let data: { secure_url?: unknown; public_id?: unknown; width?: unknown; height?: unknown } = {};
  try { data = JSON.parse(sent.body) as typeof data; } catch { data = {}; }
  const url = typeof data.secure_url === 'string' ? data.secure_url : '';
  const publicId = typeof data.public_id === 'string' ? data.public_id : '';
  if (!isHttps(url) || !publicId) throw new Error(IMAGE_UPLOAD_FAILED);
  const px = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
  return { url, publicId, width: px(data.width), height: px(data.height) };
}

/** Upload one picture. `getTarget` is the API call that signs it. */
export async function uploadPublicImage(file: PickedFile, getTarget: (contentType: string) => Promise<ImageUploadCreds>): Promise<UploadedImage> {
  if (kindOf(file) !== 'photo') throw new Error(NOT_A_PHOTO);
  const contentType = uploadType(file);
  const creds = await getTarget(contentType);
  if (creds.provider === 'mock') {
    await new Promise((r) => setTimeout(r, 400));
    return { url: file.uri, publicId: `demo/promo-${Date.now()}`, width: 1280, height: null };
  }
  const req = imageUploadRequest(creds, contentType);
  let sent: UploadSent;
  try {
    sent = await sendFile(file, req, () => {}, new AbortController().signal);
  } catch {
    // Never pass on the raw error: it can carry the signed address.
    throw new Error(IMAGE_UPLOAD_FAILED);
  }
  return imageFromUpload(creds, sent);
}
