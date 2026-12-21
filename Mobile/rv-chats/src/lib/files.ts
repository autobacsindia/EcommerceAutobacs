/**
 * Chat files. Attachments come as server paths (/api/v1/chat/channels/:id/files/:name,
 * readable only by people in that chat) or, for older uploads, full https URLs.
 * Pure — tests/files.test.ts.
 */

/** Full address for an attachment URL, given the API base (…/api/v1). */
export function fileUrl(apiBase: string, url: string): string {
  // Already a full address — or a photo still on this phone, shown while it is being sent.
  if (/^(https?|file|content|ph|blob|data):/i.test(url)) return url;
  const origin = apiBase.replace(/\/api\/v\d+\/?$/, '');
  return `${origin}${url.startsWith('/') ? '' : '/'}${url}`;
}

/** Is this address on our own server (so the sign-in header may be sent with it)? */
export function isOurFile(apiBase: string, uri: string): boolean {
  const origin = apiBase.replace(/\/api\/v\d+\/?$/, '');
  return uri.startsWith(`${origin}/`);
}

/** Ask the server for the file as a download rather than to show inline. */
export function downloadUrl(url: string): string {
  return /^\/api\//.test(url) || /\/api\/v\d+\/chat\//.test(url) ? `${url}${url.includes('?') ? '&' : '?'}download=1` : url;
}

export function prettySize(bytes: number | undefined): string {
  if (!bytes || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Same limits as the web chat (Front-end/web/src/lib/attachments.ts): the server enforces them too. */
export const MAX_FILES = 10;
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 40 * 1024 * 1024;
/**
 * How long a video recorded from the chat may be. iPhones record at the medium
 * quality we ask for, so two minutes fit in 40 MB. Android ignores that setting
 * and films at the camera app's own quality (about 17–20 Mbit/s at full HD), so
 * only a short clip fits; a longer one would be refused after filming.
 */
export const recordVideoSeconds = (os: string): number => (os === 'ios' ? 120 : 15);
/** One message's files together (the server refuses a bigger request outright: config/attachments.js). */
export const MAX_TOTAL_BYTES = 40 * 1024 * 1024;

/**
 * Which of the picked files still fit in one message, given what is already
 * attached: at most MAX_FILES files and MAX_TOTAL_BYTES together. Files are
 * taken in the order picked; one that does not fit is left out and the next
 * smaller one may still go in.
 */
export function fitInMessage<F extends { size?: number }>(attached: F[], picked: F[]): { fit: F[]; tooMany: boolean; tooBig: boolean } {
  let count = attached.length;
  let bytes = attached.reduce((n, f) => n + (f.size ?? 0), 0);
  const fit: F[] = [];
  let tooMany = false;
  let tooBig = false;
  for (const f of picked) {
    if (count >= MAX_FILES) {
      tooMany = true;
      continue;
    }
    if (bytes + (f.size ?? 0) > MAX_TOTAL_BYTES) {
      tooBig = true;
      continue;
    }
    fit.push(f);
    count += 1;
    bytes += f.size ?? 0;
  }
  return { fit, tooMany, tooBig };
}

/**
 * How long to wait for an upload before calling it failed: a minute, plus
 * time for the bytes at a slow mobile-data speed (about 100 KB a second),
 * never more than seven minutes. A 40 MB video gets the full seven.
 */
export function uploadTimeoutMs(bytes: number): number {
  const extra = Math.ceil(Math.max(0, bytes) / (100 * 1024)) * 1000;
  return Math.min(7 * 60_000, 60_000 + extra);
}

/**
 * Files that run something when opened: chat shares them, but asks before
 * opening one. Same list on the website (components/chat/riskyFile.ts).
 */
const RISKY = /\.(exe|msi|msix|appx|com|scr|pif|cpl|bat|cmd|ps1|psm1|vbs|vbe|js|jse|mjs|cjs|wsf|wsh|hta|reg|lnk|jar|apk|apks|xapk|aab|ipa|dmg|pkg|app|command|sh|bash|deb|rpm|appimage|iso|img)$/i;
export const isRiskyFile = (name: string): boolean => RISKY.test(name.trim());

/** Videos chat can play get the larger size cap; other formats go as plain files. */
const isPlayableVideo = (f: { name: string; mime: string }): boolean =>
  /^video\/(mp4|quicktime|x-m4v|webm)$/i.test(f.mime)
  || (/^(|application\/octet-stream)$/i.test(f.mime) && /\.(mp4|mov|m4v|webm)$/i.test(f.name));

/** A voice message (recorded in the app): played in the bubble, not opened as a file. */
export function isVoice(a: { mime?: string }): boolean {
  return /^audio\//i.test(a.mime ?? '');
}

/** 0:07, 1:32 — a voice message's length. */
export function voiceClock(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Longest voice message (the recording stops itself here), and shortest worth sending. */
export const VOICE_MAX_MS = 5 * 60_000;
export const VOICE_MIN_MS = 800;

/** One plain sentence when a picked file cannot be sent, or null when it can. Any type is fine; only size matters. */
export function fileProblem(f: { name: string; mime: string; size?: number }): string | null {
  if (f.size === 0) return `"${f.name}" is empty.`;
  const video = isPlayableVideo(f);
  if (f.size && f.size > (video ? MAX_VIDEO_BYTES : MAX_FILE_BYTES)) return `"${f.name}" is too big. Files can be up to 10 MB (videos 40 MB).`;
  return null;
}

export function fileIcon(mime: string): 'image-outline' | 'videocam-outline' | 'document-text-outline' | 'grid-outline' | 'document-outline' {
  if (mime.startsWith('image/')) return 'image-outline';
  if (mime.startsWith('video/')) return 'videocam-outline';
  if (mime === 'application/pdf') return 'document-text-outline';
  if (/sheet|excel|csv/.test(mime)) return 'grid-outline';
  return 'document-outline';
}

/** Voice message speeds (WhatsApp's). */
export type VoiceRate = 1 | 1.5 | 2;
export const nextVoiceRate = (r: VoiceRate): VoiceRate => (r === 1 ? 1.5 : r === 1.5 ? 2 : 1);
