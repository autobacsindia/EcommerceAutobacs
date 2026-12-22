/**
 * What another app handed to RV Chats through the phone's share menu, turned
 * into a draft. Pure — tests/share.test.ts.
 */
import type { LocalFile } from '../api/types';
import { fileProblem, fitInMessage, MAX_FILES } from '../lib/files';

/** expo-sharing opens the app with `rvchats://expo-sharing`: a signal, not a screen. */
export function isSharePath(path: unknown): boolean {
  if (typeof path !== 'string') return false;
  const clean = path.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/^\/+/, '');
  return /^expo-sharing(?:[/?#]|$)/.test(clean);
}

type Payload = { value: string; shareType: string };
type Resolved = Payload & { contentUri?: string | null; contentMimeType?: string | null; mimeType?: string; contentSize?: number | null; originalName?: string | null };

export const isWords = (p: Payload): boolean => p.shareType === 'text' || p.shareType === 'url';

/** Shared text and links, as they were. */
export const sharedText = (list: Payload[]): string => list.filter(isWords).map((p) => p.value.trim()).filter(Boolean).join('\n');

const EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/heic': 'heic',
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'application/pdf': 'pdf',
};

/** One shared file. Some apps give no ending ("1000012345"), so one is added when the type is known. */
export function sharedFile(p: Resolved): LocalFile | null {
  if (isWords(p) || !p.contentUri) return null;
  const mime = p.contentMimeType || p.mimeType || 'application/octet-stream';
  const raw = (p.originalName ?? '').trim();
  const base = raw && raw !== 'unknown' ? raw : mime.startsWith('image/') ? 'photo' : mime.startsWith('video/') ? 'video' : 'file';
  const name = /\.[A-Za-z0-9]{1,8}$/.test(base) || !EXT[mime] ? base : `${base}.${EXT[mime]}`;
  // Android writes file:/data/…; the photo view and the uploader want file:///data/…
  const uri = p.contentUri.replace(/^file:\/(?!\/)/, 'file:///');
  return { uri, name, mime, ...(p.contentSize ? { size: p.contentSize } : {}) };
}

/** Files that can be sent at all, and one sentence for each that cannot. */
export function checkFiles(files: LocalFile[]): { ok: LocalFile[]; problems: string[] } {
  const ok: LocalFile[] = [];
  const problems: string[] = [];
  for (const f of files) {
    const why = fileProblem(f);
    if (why) problems.push(why);
    else ok.push(f);
  }
  return { ok, problems };
}

/** Which of them still fit beside the files already waiting in that chat's box. */
export function fitDraft(had: LocalFile[], files: LocalFile[]): { fit: LocalFile[]; problems: string[] } {
  const { fit, tooMany, tooBig } = fitInMessage(had, files);
  return {
    fit,
    problems: [
      ...(tooMany ? [`One message can carry up to ${MAX_FILES} files.`] : []),
      ...(tooBig ? ['One message can carry up to 40 MB of files together. Send the rest in another message.'] : []),
    ],
  };
}

/** Shared words go after anything already typed there. */
export const joinText = (had: string, text: string): string => (had.trim() && text ? `${had.replace(/\s+$/, '')}\n${text}` : had.trim() ? had : text);

/** One line saying what is being shared. */
export function describeShare(text: string, files: LocalFile[]): string {
  if (!files.length) return text;
  if (files.length === 1) return files[0].name;
  const all = (kind: string) => files.every((f) => f.mime.startsWith(kind));
  return `${files.length} ${all('image/') ? 'photos' : all('video/') ? 'videos' : 'files'}`;
}

/** Is the screen just under the top one already this chat's conversation (not its Order updates)? */
export function chatIsUnder(routes: { name: string; params?: object }[] | undefined, channelId: string): boolean {
  const under = routes?.[routes.length - 2];
  const p = (under?.params ?? {}) as { id?: unknown; view?: unknown };
  return under?.name === 'chat/[id]' && p.id === channelId && p.view !== 'updates';
}
