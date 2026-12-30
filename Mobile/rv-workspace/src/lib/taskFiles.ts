/**
 * Files on tasks, comments and project updates: the same types and limits as
 * RV web (lib/attachments.ts CHAT_FILES, components/tasks/media.tsx) and the
 * server (services/chatAttachmentService.js). A wrong or too-big file is
 * refused before sending, in the web's words; the server still checks the bytes.
 * Pure: tests/taskFiles.test.ts.
 */
import { kindOf, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS_TOTAL_BYTES, mb, type PickedFile } from './attachments';

export const TASK_FILES_MAX = 30;
export const COMMENT_FILES_MAX = 10;
/** The problems log (server services/staffProblemService.js): the same file types. */
export const PROBLEM_FILES_MAX = 20;
export const PROBLEM_FILES_PER_UPLOAD = 10;
export const PROBLEM_TITLE_MAX = 200;
export const PROBLEM_TEXT_MAX = 5000;
export const MAX_TASK_VIDEO_BYTES = 40 * 1024 * 1024;

const DOC_MIME: Record<string, string> = {
  pdf: 'application/pdf', csv: 'text/csv', txt: 'text/plain',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
  mp4: 'video/mp4', m4v: 'video/x-m4v', mov: 'video/quicktime', webm: 'video/webm',
};
const TYPES = new Set(Object.values(DOC_MIME));
/** What the phone's file chooser is asked to show. */
export const TASK_PICK_TYPES = [...TYPES, 'text/comma-separated-values', 'application/csv', 'application/vnd.ms-excel'];

const extOf = (name?: string | null) => {
  const last = String(name || '').toLowerCase().split(/[?#]/)[0].split('/').pop() || '';
  return last.includes('.') ? last.split('.').pop() || '' : '';
};

/**
 * The type to send. Phones label a CSV or an Office file in many ways, so a
 * name the server knows decides; without one, the label does. '' = not taken.
 */
export function taskFileType(f: Pick<PickedFile, 'mimeType' | 'name'>): string {
  const type = String(f.mimeType || '').toLowerCase();
  if (type === 'image/jpg' || type === 'image/pjpeg') return 'image/jpeg';
  if (/^(image|video)\//.test(type)) return TYPES.has(type) ? type : '';
  return DOC_MIME[extOf(f.name)] || (TYPES.has(type) ? type : kindOf(f) === 'pdf' ? 'application/pdf' : '');
}

const nameOf = (f: PickedFile) => (f.name ? `"${f.name}"` : 'That file');

/** Keep what the server would take; say why the rest were left out. */
export function addTaskFiles(current: PickedFile[], picked: PickedFile[], max: number): { files: PickedFile[]; problem: string } {
  const files = [...current];
  const problems: string[] = [];
  let total = files.reduce((n, f) => n + (f.size ?? 0), 0);
  for (const f of picked) {
    const type = taskFileType(f);
    if (!type) { problems.push(`${nameOf(f)} can't be attached. Photos, videos (MP4, MOV, WebM), PDFs, spreadsheets, Word or text files only.`); continue; }
    const video = type.startsWith('video/');
    const cap = video ? MAX_TASK_VIDEO_BYTES : MAX_ATTACHMENT_BYTES;
    if ((f.size ?? 0) > cap) {
      problems.push(video ? `${nameOf(f)} is ${mb(f.size!)}. Videos can be up to ${mb(cap)}. Send a shorter clip.` : `${nameOf(f)} is over ${mb(cap)} and was not added.`);
      continue;
    }
    if (files.some((x) => x.uri === f.uri)) continue;
    if (files.length >= max) { problems.push(max > 0 ? `Only ${max} file${max === 1 ? '' : 's'} fit here.` : 'No more files fit here.'); break; }
    if (total + (f.size ?? 0) > MAX_ATTACHMENTS_TOTAL_BYTES) { problems.push(`One post can carry up to ${mb(MAX_ATTACHMENTS_TOTAL_BYTES)} of files. Send the rest in the next one.`); break; }
    total += f.size ?? 0;
    files.push({ ...f, mimeType: type });
  }
  return { files, problem: problems.join(' ') };
}

/** Big files need longer than one minute on mobile data: a second more for every 50 KB, ten minutes at most. */
export function uploadTimeout(files: PickedFile[]): number {
  const bytes = files.reduce((n, f) => n + (f.size ?? 0), 0);
  return Math.min(600_000, 60_000 + Math.round(bytes / 51_200) * 1000);
}

/** The stored name: the last part of a file's address (what DELETE and an update's `keep` take). */
export const storedName = (url: string): string => {
  const last = url.split(/[?#]/)[0].split('/').pop() ?? '';
  try { return decodeURIComponent(last); } catch { return last; }
};

/** A safe name for the phone's own copy, always with an ending so the right app opens it. */
export function localName(f: { url: string; name: string; mime: string }): string {
  const base = storedName(f.url).replace(/[^\w.-]+/g, '-').replace(/^[-.]+/, '').slice(-90) || 'file';
  if (extOf(base)) return base;
  const ext = extOf(f.name) || Object.keys(DOC_MIME).find((k) => DOC_MIME[k] === f.mime) || 'bin';
  return `${base}.${ext}`;
}

/** "340 KB", "2.4 MB"; '' when unknown. */
export function sizeText(bytes: number): string {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function fileIcon(f: { mime: string; kind?: string }): 'videocam-outline' | 'image-outline' | 'grid-outline' | 'document-text-outline' {
  if (f.kind === 'video' || f.mime.startsWith('video/')) return 'videocam-outline';
  if (f.kind === 'image' || f.mime.startsWith('image/')) return 'image-outline';
  return /csv|sheet|excel/.test(f.mime) ? 'grid-outline' : 'document-text-outline';
}
