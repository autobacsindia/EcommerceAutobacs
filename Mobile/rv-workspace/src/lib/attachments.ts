/**
 * Staff attachment rules on the phone — the same numbers as the server
 * (Back-end/server/config/attachments.js) and RV web (lib/attachments.ts):
 * a photo (JPG, PNG, WebP) or a PDF, 10 MB each, 20 files and 40 MB in one save.
 * Change all three together.
 *
 * The phone refuses a wrong or too-big file before sending, with a plain
 * message. The server still decides from the file's bytes; if it refuses, its
 * own message is shown.
 */

export const MAX_ATTACHMENTS = 20;
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENTS_TOTAL_BYTES = 40 * 1024 * 1024;

export const mb = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`;

/** A file chosen or photographed on the phone, ready to upload. */
export type PickedFile = { uri: string; mimeType: string; name?: string; size?: number };

export type AttachmentKind = 'photo' | 'pdf' | 'video';

const PDF_LABELS = new Set(['application/pdf', 'application/x-pdf', 'application/acrobat', 'applications/vnd.pdf', 'text/pdf', 'text/x-pdf']);
const NO_LABEL = new Set(['', 'application/octet-stream', 'binary/octet-stream', 'application/unknown']);
const PHOTO_LABELS = new Set(['image/jpeg', 'image/jpg', 'image/pjpeg', 'image/png', 'image/webp']);
const PHOTO_EXT = new Set(['jpg', 'jpeg', 'png', 'webp']);
const VIDEO_EXT = new Set(['mp4', 'mov', 'm4v', 'webm']);

const extOf = (name?: string | null) => String(name || '').toLowerCase().split(/[?#]/)[0].split('.').pop() || '';

/**
 * What a file claims to be — the server's own first sieve (uploadMiddleware
 * `claimedKind`): by its label, or by its name when the label says nothing.
 */
export function kindOf(file: { mimeType?: string | null; name?: string | null }): AttachmentKind | null {
  const type = String(file.mimeType || '').toLowerCase();
  if (PHOTO_LABELS.has(type)) return 'photo';
  if (PDF_LABELS.has(type)) return 'pdf';
  if (type.startsWith('video/')) return 'video';
  if (NO_LABEL.has(type)) {
    const ext = extOf(file.name);
    if (ext === 'pdf') return 'pdf';
    if (PHOTO_EXT.has(ext)) return 'photo';
    if (VIDEO_EXT.has(ext)) return 'video';
  }
  return null;
}

export const isPdfFile = (file: { mimeType?: string | null; name?: string | null }) => kindOf(file) === 'pdf';

/** The label sent with the file: what the server's sieve expects for its kind. */
export function uploadType(file: PickedFile): string {
  const kind = kindOf(file);
  if (kind === 'pdf') return 'application/pdf';
  const type = String(file.mimeType || '').toLowerCase();
  if (kind === 'photo') {
    if (type === 'image/png' || type === 'image/webp') return type;
    if (NO_LABEL.has(type)) {
      const ext = extOf(file.name);
      return ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
    }
    return 'image/jpeg';
  }
  return type || 'application/octet-stream';
}

const EXT_FOR: Record<string, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** A safe file name for the upload part: the picked name (cleaned), with the extension its type needs. */
export function uploadName(file: PickedFile, index = 0, now = Date.now()): string {
  const type = uploadType(file);
  const ext = EXT_FOR[type] || extOf(file.name) || 'bin';
  // The last path part only, without its extension; nothing but letters, digits, . _ - and never a leading dot.
  const last = String(file.name || '').split(/[\\/]/).pop() || '';
  const base = last.replace(/\.[^.]*$/, '').replace(/[^\w.-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 60);
  return base ? `${base}.${ext}` : `${type === 'application/pdf' ? 'file' : 'photo'}-${now}${index ? `-${index}` : ''}.${ext}`;
}

const label = (file: PickedFile) => (file.name ? `"${file.name}"` : 'That file');

/** Why this one file cannot be attached ('' = fine). `pdf: false` for the photo-only fields. */
export function fileProblem(file: PickedFile, opts: { pdf: boolean; maxBytes?: number }): string {
  const kind = kindOf(file);
  if (kind !== 'photo' && !(opts.pdf && kind === 'pdf')) {
    return opts.pdf ? `${label(file)} is not a photo (JPG, PNG, WebP) or a PDF.` : `${label(file)} is not a photo (JPG, PNG or WebP).`;
  }
  const max = opts.maxBytes ?? MAX_ATTACHMENT_BYTES;
  if (typeof file.size === 'number' && file.size > max) return `${label(file)} is bigger than ${mb(max)}. Choose a smaller file.`;
  return '';
}

/**
 * Add newly picked files to the ones already attached. Keeps what fits, and
 * says in plain words what was left out (wrong type, too big, too many, or the
 * save would pass the total the server takes).
 */
export function addFiles(
  current: PickedFile[], picked: PickedFile[], opts: { pdf: boolean; max: number; maxBytes?: number; maxTotalBytes?: number },
): { files: PickedFile[]; problem: string } {
  const files = [...current];
  const problems: string[] = [];
  const cap = opts.maxTotalBytes ?? MAX_ATTACHMENTS_TOTAL_BYTES;
  let total = files.reduce((n, f) => n + (f.size ?? 0), 0);
  for (const f of picked) {
    const p = fileProblem(f, opts);
    if (p) { problems.push(p); continue; }
    if (files.some((x) => x.uri === f.uri)) continue;
    if (files.length >= opts.max) { problems.push(`Only ${opts.max} file${opts.max === 1 ? '' : 's'} can be attached here.`); break; }
    if (total + (f.size ?? 0) > cap) { problems.push(`These files add up to more than ${mb(cap)}. Send fewer at a time.`); break; }
    total += f.size ?? 0;
    files.push(f);
  }
  return { files, problem: problems.join(' ') };
}
