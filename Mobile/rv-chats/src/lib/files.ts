/**
 * Chat files. Attachments come as server paths (/api/v1/chat/channels/:id/files/:name,
 * readable only by people in that chat) or, for older uploads, full https URLs.
 * Pure — tests/files.test.ts.
 */

/** Full address for an attachment URL, given the API base (…/api/v1). */
export function fileUrl(apiBase: string, url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  const origin = apiBase.replace(/\/api\/v\d+\/?$/, '');
  return `${origin}${url.startsWith('/') ? '' : '/'}${url}`;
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

/** What the server accepts (services/chatAttachmentService.js). */
const ACCEPTED = /^(image\/(jpeg|jpg|png|webp|gif)|video\/(mp4|quicktime|x-m4v|webm)|audio\/(mp4|m4a|x-m4a|aac)|application\/pdf|text\/(csv|plain)|application\/vnd\.openxmlformats-officedocument\.(spreadsheetml\.sheet|wordprocessingml\.document))$/i;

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

export function acceptedType(mime: string): boolean {
  return ACCEPTED.test(mime);
}

/** One plain sentence when a picked file cannot be sent, or null when it can. */
export function fileProblem(f: { name: string; mime: string; size?: number }): string | null {
  if (!acceptedType(f.mime)) return `"${f.name}" can't be sent. Share a photo, video, PDF, Excel (.xlsx), Word (.docx) or CSV file.`;
  const video = f.mime.startsWith('video/');
  if (f.size && f.size > (video ? MAX_VIDEO_BYTES : MAX_FILE_BYTES)) return `"${f.name}" is too big (over ${video ? 40 : 10} MB).`;
  return null;
}

export function fileIcon(mime: string): 'image-outline' | 'videocam-outline' | 'document-text-outline' | 'grid-outline' | 'document-outline' {
  if (mime.startsWith('image/')) return 'image-outline';
  if (mime.startsWith('video/')) return 'videocam-outline';
  if (mime === 'application/pdf') return 'document-text-outline';
  if (/sheet|excel|csv/.test(mime)) return 'grid-outline';
  return 'document-outline';
}
