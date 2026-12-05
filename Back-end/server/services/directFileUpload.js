/**
 * Browser → private bucket for staff files (project updates, task comments,
 * task files, team chat), so a photo or video never travels in a request body.
 *
 * ── Why ─────────────────────────────────────────────────────────────────────
 * The panel calls the API through the website's `/api/*` proxy, and the host
 * (Vercel) refuses any request body over ~4.5 MB with
 * "FUNCTION_PAYLOAD_TOO_LARGE" before it reaches us. Two small phone clips
 * (2.3 MB + 3.2 MB) were enough to fail. Here the browser asks for one
 * presigned PUT per file, sends the bytes straight to storage, and then posts
 * only the keys — a few hundred bytes of JSON.
 *
 * ── What the server still decides ───────────────────────────────────────────
 *   - WHERE: the key is `<folder>/<13-digit ms>-<8 hex>-<clean name>.<ext>`,
 *     the same shape as a file stored through the API, so the existing
 *     access-checked file route reads it with no change;
 *   - WHAT: the type is from the allowlist (services/chatAttachmentService.js),
 *     the extension from the type, never from the file's own name;
 *   - HOW BIG: the PUT is signed for the exact declared size, so storage itself
 *     refuses a bigger body. When the keys come back the size is read again
 *     from storage (HEAD), and the first bytes are checked against the type —
 *     R2 enforces neither the type nor (without the signed length) the size.
 *
 * A file uploaded but never posted stays in the private bucket unreferenced
 * (nobody can read it: the file route only serves files on a live update).
 */
import crypto from 'crypto';
import AppError from '../utils/AppError.js';
import { storageProvider } from '../config/storage.js';
import { presignPut, headObject, getObjectHead } from './storage/r2Provider.js';
import { deletePrivateAsset } from './storage/privateUploads.js';
import { SNIFF_BYTES } from './storage/contentSniff.js';
import {
  attachmentType, declaredType, assertRealFiles, safeName, chatFileType, CHAT_FILE_NAME,
} from './chatAttachmentService.js';
import { MAX_ATTACHMENT_BYTES, mb } from '../config/attachments.js';

const fail = (message, status = 400) => new AppError(message, status, { expose: true });

/** Default caps: 25 MB a video, 10 MB anything else. */
export const DIRECT_VIDEO_MAX_BYTES = 25 * 1024 * 1024;
export const directCapFor = (kind) => (kind === 'video' ? DIRECT_VIDEO_MAX_BYTES : MAX_ATTACHMENT_BYTES);

/** The sentence shown when one file is over its cap. */
export const tooBigMessage = (name, size, kind, cap) => (kind === 'video'
  ? `"${name}" is ${mb(size)} — videos can be up to ${mb(cap)}. Send a shorter clip.`
  : `"${name}" is ${mb(size)} — photos and documents can be up to ${mb(cap)}.`);

const NOT_ALLOWED = 'can’t be attached — photos, videos (MP4, MOV, WebM), PDFs, spreadsheets, Word or text files only.';
const NOT_VERIFIED = 'One of the files did not finish uploading. Please add it again.';

function assertStorage() {
  if (storageProvider() !== 'r2') throw fail('File storage is not set up here, so files can’t be added.', 503);
}

/** The name people see, from a stored basename: its upload prefix dropped. */
export const displayName = (basename) => String(basename).replace(/^\d{13}-[a-z0-9]{8}-/, '');

/**
 * One presigned PUT per file, into `folder`.
 * @param {string} folder   server-computed, e.g. `projects/<id>`
 * @param {Array<{ name, type, size }>} files   what the browser is about to send
 * @returns {Promise<Array<{ key, uploadUrl, contentType, name, size }>>}
 */
export async function directUploadTargets(folder, files, { maxFiles, capFor = directCapFor } = {}) {
  assertStorage();
  const list = Array.isArray(files) ? files : [];
  if (!list.length) throw fail('Pick a file first.');
  if (list.length > maxFiles) throw fail(`Attach at most ${maxFiles} files at a time.`);
  const planned = list.map((f) => {
    const original = String(f?.name ?? 'file').slice(0, 200);
    const mime = declaredType({ mimetype: f?.type, originalname: original });
    const type = attachmentType(mime);
    if (!type) throw fail(`"${original}" ${NOT_ALLOWED}`);
    const size = Number(f?.size);
    if (!Number.isSafeInteger(size) || size <= 0) throw fail(`"${original}" is empty.`);
    const cap = capFor(type.kind);
    if (size > cap) throw fail(tooBigMessage(original, size, type.kind, cap));
    const name = safeName(original, type.ext);
    const key = `${folder}/${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${name}`;
    return { key, mime, name, size };
  });
  return Promise.all(planned.map(async ({ key, mime, name, size }) => {
    // Signed for the exact length: storage refuses any other body size.
    const { url } = await presignPut({ key, scope: 'private', contentType: mime, contentLength: size });
    return { key, uploadUrl: url, contentType: mime, name, size };
  }));
}

/**
 * How long after its link was issued an upload may still be posted. Keys carry
 * their minting time, so an old key (a file someone already shared, whose name
 * anyone in the conversation can see) is refused before any lookup.
 */
export const DIRECT_KEY_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** True when `key` is one directUploadTargets could have minted for `folder`, recently. */
export function isOwnKey(folder, key, now = Date.now()) {
  const k = String(key ?? '');
  if (!k.startsWith(`${folder}/`)) return false;
  const base = k.slice(folder.length + 1);
  if (base.includes('/') || !CHAT_FILE_NAME.test(base) || !chatFileType(base)) return false;
  const minted = Number(base.slice(0, 13));
  return minted <= now + 60_000 && now - minted <= DIRECT_KEY_MAX_AGE_MS;
}

/**
 * Check uploaded keys and turn them into file refs ready to save. Everything is
 * read back from storage. All or nothing: on any failure the batch's objects
 * are removed (they are fresh, unreferenced uploads — callers refuse keys that
 * are already on a record BEFORE calling this, see `taken`).
 *
 * @param {string}   folder
 * @param {string[]} keys
 * @param {object}   opts
 * @param {Function} [opts.capFor]
 * @param {Function} [opts.taken]  async (keys) => true when any key is already on a record
 * @returns {Promise<Array<{ publicId, provider, kind, name, mime, size }>>}
 */
export async function claimDirectUploads(folder, keys, { capFor = directCapFor, taken } = {}) {
  const list = [...new Set((Array.isArray(keys) ? keys : []).map(String))];
  if (!list.length) return [];
  assertStorage();
  if (!list.every((k) => isOwnKey(folder, k))) throw fail(NOT_VERIFIED);
  // Someone else's file is never "claimed" (and never deleted) through here.
  if (taken && await taken(list)) throw fail(NOT_VERIFIED);

  const discard = () => Promise.all(list.map((publicId) => deletePrivateAsset({ publicId, provider: 'r2' })));
  try {
    return await Promise.all(list.map(async (key) => {
      const basename = key.slice(folder.length + 1);
      const { mime, kind } = chatFileType(basename);
      const name = displayName(basename);
      const head = await headObject({ key, scope: 'private' });
      if (!head || !(head.bytes > 0)) throw fail(NOT_VERIFIED);
      const cap = capFor(kind);
      if (head.bytes > cap) throw fail(tooBigMessage(name, head.bytes, kind, cap));
      const bytes = await getObjectHead({ key, scope: 'private', bytes: SNIFF_BYTES });
      assertRealFiles([{ mimetype: mime, buffer: Buffer.from(bytes || []), originalname: name }]);
      return { publicId: key, provider: 'r2', kind, name, mime, size: head.bytes };
    }));
  } catch (err) {
    // A refused file is removed; a storage outage keeps them, so a retry can still post them.
    if ((err?.statusCode ?? 500) < 500) await discard();
    throw err;
  }
}

export default { directUploadTargets, claimDirectUploads, isOwnKey, displayName, directCapFor, DIRECT_VIDEO_MAX_BYTES };
