/** Media, documents and links of a chat. Pure — tests/chatExtras.test.ts. */
import type { Attachment, Message } from '../api/types';
import { senderName } from './format';
import { isVoice } from './files';

export type Photo = { url: string; name: string; mime: string; by?: string; at?: string; messageId?: string };

/** Every photo in these messages, oldest first — what the full-screen viewer swipes through. */
export function photosOf(messages: Message[]): Photo[] {
  return messages
    .filter((m) => !m.deleted && !m.pending)
    .flatMap((m) =>
      m.attachments
        .filter((a) => a.kind === 'image')
        .map((a) => ({ url: a.url, name: a.name, mime: a.mime, by: senderName(m), at: m.createdAt, messageId: m.id })),
    );
}

type FileLike = Pick<Attachment, 'mime'>;
export const isMedia = (f: FileLike): boolean => /^(image|video)\//.test(f.mime);
/** Documents: everything that is not a photo, a video or a voice message. */
export const isDocument = (f: FileLike): boolean => !isMedia(f) && !isVoice(f);

/** The web links in a message, in order, each once. */
export function linksIn(text: string): string[] {
  const found = text.match(/https?:\/\/[^\s<>"'()]+/g) ?? [];
  return [...new Set(found.map((u) => u.replace(/[),.;:!?\]*_~]+$/, '')))];
}

export const hostOf = (url: string): string => url.replace(/^https?:\/\/(www\.)?/, '').split(/[/?#]/)[0];
