/** Shapes of GET /api/staff/whatsapp-chats (Back-end services/rexa/chatPanelService.js). */
import type { ResolutionEntry, Resolved } from '@/components/staff/leads/ResolveControl';
export type ChatMode = 'off' | 'shadow' | 'allowlist' | 'live';
export type MessageState = 'pending' | 'answered' | 'skipped' | 'failed' | 'sent' | 'shadow' | 'blocked' | 'sending';

export interface ChatHandoff {
  reason: string;
  label: string;
  summary: string;
  at: string | null;
  leadId: string | null;
}

/** What the AI did since the team last wrote, and what it asked for that nobody answered. */
export interface ChatAway {
  aiReplies: number;
  lastStaff: { name: string; at: string } | null;
  asked: { label: string; summary: string; at: string | null } | null;
}

/** The kept "What happened so far?" summary. `current: false` = messages came in after it. */
export interface CatchUp {
  customer: string;
  wants: string[];
  discussed: string[];
  promised: string[];
  pending: string[];
  /** Replies typed in Waplify or the Instagram app, whose words we never get. */
  unreadable: number;
  at: string;
  current: boolean;
}

export interface ChatMessage {
  id: string;
  dir: 'in' | 'out';
  by: 'customer' | 'assistant' | 'system' | 'staff';
  text: string;
  type: string;
  state: MessageState;
  note: string | null;
  tools: string[];
  /** by: 'staff' — who replied from the panel. */
  staffName?: string | null;
  /** An approved template sent after the 24-hour window. */
  template?: string | null;
  /** The English a salesperson asked for ("Translate"), kept on the message. */
  translation?: MessageTranslation | null;
  /** A photo / voice note / file is on the message; its bytes come from mediaHref(). */
  media?: { mime: string | null } | null;
  at: string;
}

/** The photo / file on a message, streamed through our API (never Waplify's link). */
export const mediaHref = (phone: string, messageId: string) =>
  `/api/v1/staff/whatsapp-chats/${encodeURIComponent(phone)}/messages/${encodeURIComponent(messageId)}/media`;

/** How to show a message's media: a photo, a voice note / audio, a video, or a file. */
export function mediaKind(m: Pick<ChatMessage, 'type' | 'media'>): 'image' | 'audio' | 'video' | 'file' | null {
  if (!m.media) return null;
  const mime = m.media.mime || '';
  if (mime.startsWith('image/') || (!mime && (m.type === 'image' || m.type === 'sticker'))) return 'image';
  if (mime.startsWith('audio/') || (!mime && (m.type === 'audio' || m.type === 'voice'))) return 'audio';
  if (mime.startsWith('video/') || (!mime && m.type === 'video')) return 'video';
  return 'file';
}

/** WhatsApp (through Waplify) takes a JPEG or PNG photo of 5 MB at most. */
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
const PHOTO_MAX_SIDE = 2048;

/** Must this picture be re-drawn as a JPEG before sending (wrong type or too big)? */
export const needsReencode = (file: { type: string; size: number }) =>
  !['image/jpeg', 'image/png'].includes(file.type) || file.size > PHOTO_MAX_BYTES;

/**
 * A picture ready to send: JPEG/PNG under 5 MB go as they are; anything else (a WebP,
 * a huge camera photo, a screenshot paste) is re-drawn as a JPEG, at most 2048 px on
 * the long side. Throws a plain message when the browser cannot read the picture.
 */
export async function preparePhoto(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new Error('Only photos can be sent here.');
  if (!needsReencode(file)) return file;
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('This picture could not be read. Save it as a JPG or PNG and try again.'); });
  const scale = Math.min(1, PHOTO_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This picture could not be read. Save it as a JPG or PNG and try again.');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.85, 0.7, 0.5]) {
    const blob = await new Promise<Blob | null>((r) => { canvas.toBlob(r, 'image/jpeg', quality); });
    if (blob && blob.size <= PHOTO_MAX_BYTES) return blob;
  }
  throw new Error('The photo is too large to send (5 MB at most).');
}

export interface MessageTranslation { text: string; lang: string; language: string | null }

/** POST …/messages/:id/translate. */
export type TranslateResult = { alreadyEnglish: true } | { translation: MessageTranslation };

/** The languages a reply can be translated into (Back-end config/whatsappTranslate.js). */
export const REPLY_LANGUAGES: ReadonlyArray<{ code: string; name: string }> = [
  { code: 'hi', name: 'Hindi' },
  { code: 'hinglish', name: 'Hinglish (Hindi in English letters)' },
  { code: 'ta', name: 'Tamil' },
  { code: 'ml', name: 'Malayalam' },
  { code: 'te', name: 'Telugu' },
  { code: 'kn', name: 'Kannada' },
  { code: 'bn', name: 'Bengali' },
  { code: 'mr', name: 'Marathi' },
  { code: 'gu', name: 'Gujarati' },
  { code: 'pa', name: 'Punjabi' },
  { code: 'or', name: 'Odia' },
  { code: 'ur', name: 'Urdu' },
];

/** The language the reply box offers first: the customer's, unless they write English. */
export function defaultReplyLanguage(lang: { code: string } | null | undefined): string {
  return lang && REPLY_LANGUAGES.some((l) => l.code === lang.code) ? lang.code : '';
}

/** Is there text on this message a person could translate? */
export const canTranslate = (m: ChatMessage): boolean => !!m.text?.trim() && !m.text.startsWith('[Sent from the Waplify inbox');

/** What the person looking at the chat may do (GET /staff/whatsapp-chats/:phone). */
export interface ChatReplyState {
  allowed: boolean;
  /** Free text is allowed only within 24 hours of the customer's last message. */
  windowOpen: boolean;
  windowClosesAt: string | null;
  optedOut: boolean;
}

/** The sales lead for the chat's number (matched by phone). */
export interface ChatLead {
  id: string;
  name: string;
  status: string;
  /** Which leads sheet it is on: WhatsApp-only leads are kept off Website leads. */
  channel?: 'website' | 'whatsapp';
  owner: { repId: string; name: string; userId: string | null } | null;
}

/** Where a chat's lead opens: the admin's own lead page, else the GTM leads sheet searched by number. */
export function leadHref(lead: ChatLead, phone: string, inAdmin: boolean): string {
  if (inAdmin) return `/admin/leads/${encodeURIComponent(lead.id)}`;
  const qs = new URLSearchParams({
    q: phone.replace(/^\+91/, ''), status: 'all',
    ...(lead.channel === 'whatsapp' ? { channel: 'whatsapp' } : {}),
  });
  return `/team/leads?${qs}`;
}

export interface ChatPerson { userId: string; name: string; head: boolean }

export interface ReplyTemplate { name: string; body: string; variables: number }
/** A template that exists in Waplify but cannot be sent from the panel, and why. */
export interface UnavailableTemplate { name: string; why: string }
export interface TemplateList {
  templates: ReplyTemplate[];
  unavailable?: UnavailableTemplate[];
  /** When the list was read from Waplify (ISO), or null. */
  fetchedAt?: string | null;
  reason: string | null;
}

/** The salesperson who owns a chat (only they, the GTM head and the admin reply). */
export interface ChatOwner { id: string; name: string }

export interface ChatRow {
  phone: string;
  name: string;
  owner?: ChatOwner | null;
  paused: boolean;
  needsHuman: boolean;
  handoff: ChatHandoff | null;
  lastMessageAt: string;
  lastInboundAt?: string;
  /** Hidden from the list (only in the "Hidden" list). */
  hidden?: boolean;
  /** Closed by the team; null while open. Absent from an older server. */
  resolved?: Resolved | null;
  preview: { dir: 'in' | 'out'; state: MessageState; text: string; type: string } | null;
}

export interface ChatPage { chats: ChatRow[]; nextCursor: string | null }
export interface ChatDetail extends Omit<ChatRow, 'preview' | 'lastInboundAt' | 'hidden'> {
  lastInboundAt?: string | null;
  lead?: ChatLead | null;
  /** The GTM head / admin may move the chat to someone else. */
  canMove?: boolean;
  /** "Hide chat": who hid it and when; it comes back when the customer writes again. */
  hidden?: { at: string; byName: string } | null;
  /** The GTM head / admin may hide or unhide it. */
  canHide?: boolean;
  canResolve?: boolean;
  resolutionLog?: ResolutionEntry[];
  reply?: ChatReplyState;
  /** Sprocket's one welcome reply to this chat (AI_REPLY_STYLE=first_reply). */
  firstReply?: FirstReply | null;
  /** The AI salesman's timing on this chat (AI_REPLY_STYLE=salesman); null when no AI runs. */
  ai?: AiTiming | null;
  /** Absent from an older server. */
  away?: ChatAway | null;
  catchUp?: CatchUp | null;
  /** The language the customer writes in, from their recent messages (null = not known). */
  customerLanguage?: { code: string; name: string | null } | null;
  messages: ChatMessage[];
}
export type ReplyStyle = 'first_reply' | 'every_message' | 'salesman';
export interface ChatSummary {
  mode: ChatMode; style?: ReplyStyle; humanActiveMinutes?: number; assistantName: string; needsHuman: number;
  salesWaitMinutes?: number; humanGraceMinutes?: number; pauseResumeHours?: number;
}

export interface FirstReply {
  state: 'scheduled' | 'claimed' | 'sending' | 'sent' | 'skipped' | 'shadow' | 'failed';
  dueAt: string | null;
  at: string | null;
  note: string | null;
}

/** One line for staff about Sprocket's welcome reply on this chat, or null. */
export function firstReplyLine(fr: FirstReply | null | undefined, name: string, fmt: (iso: string) => string): string | null {
  if (!fr) return null;
  switch (fr.state) {
    case 'scheduled':
      return fr.dueAt
        ? `${name} will send one welcome reply at ${fmt(fr.dueAt)} if nobody from the team answers first.`
        : `${name} will send one welcome reply if nobody from the team answers first.`;
    case 'claimed':
    case 'sending':
      return `${name} is sending the welcome reply now.`;
    case 'sent':
      return `${name} sent the welcome reply${fr.at ? ` at ${fmt(fr.at)}` : ''}. Everything after that is up to the team.`;
    case 'shadow':
      return `${name} only drafted the welcome reply (not sent).`;
    case 'skipped':
      return `${name} stayed quiet: ${fr.note || 'a team member is handling this chat.'}`;
    case 'failed':
      return `${name}'s welcome reply was not delivered. Please answer this customer.`;
    default:
      return null;
  }
}

/**
 * When the AI salesman answers unless a person does first, and when a person's pause
 * hands the chat back. ISO strings from the server.
 */
export interface AiTiming {
  replyAt: string | null;
  why: 'wait' | 'grace' | null;
  pauseEndsAt: string | null;
}

/** "2:41" from milliseconds (never negative). */
export const mmss = (ms: number): string => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

/**
 * The banner over a salesman chat: "AI will reply in 2:41 unless you answer".
 * null when there is nothing to say (no AI, nothing waiting, paused with no end).
 */
export function aiTimingLine(ai: AiTiming | null | undefined, name: string, nowMs: number, fmt: (iso: string) => string): string | null {
  if (!ai) return null;
  if (ai.replyAt) {
    const left = new Date(ai.replyAt).getTime() - nowMs;
    if (left <= 0) return `${name} is answering now, because nobody from the team replied.`;
    return ai.why === 'grace'
      ? `${name} will reply in ${mmss(left)} unless you answer. You were on this chat, so it is waiting longer.`
      : `${name} will reply in ${mmss(left)} unless you answer.`;
  }
  if (ai.pauseEndsAt) return `You are handling this chat. It goes back to ${name} at ${fmt(ai.pauseEndsAt)} if nobody from the team writes before then.`;
  return null;
}

/** What staff read on a message that is not a plain sent / received one. */
export const STATE_LABEL: Record<string, string> = {
  shadow: 'Draft, not sent',
  blocked: 'Held back, not sent',
  failed: 'Not delivered',
  skipped: 'No automatic reply',
  pending: 'Waiting',
  sending: 'Sending…',
};

/** Who wrote an outgoing message, as the bubble labels it. */
export function senderLabel(m: ChatMessage, assistantName: string): string {
  if (m.dir === 'in') return 'Customer';
  if (m.by === 'staff') return m.staffName || 'Team';
  if (isWaplifyMessage(m)) return 'Waplify';
  if (m.by === 'system') return 'AI · automatic line';
  return `AI · ${assistantName}`;
}

/** Waplify's own automatic reply (welcome / away), or a very quick reply from its inbox. */
const isWaplifyMessage = (m: Pick<ChatMessage, 'dir' | 'by' | 'staffName'>): boolean =>
  m.dir === 'out' && m.by === 'system' && m.staffName === 'Waplify';

/** Written by the AI (or its fixed fallback line), not by a person. */
export const isAiMessage = (m: Pick<ChatMessage, 'dir' | 'by' | 'staffName'>): boolean =>
  m.dir === 'out' && (m.by === 'assistant' || m.by === 'system') && !isWaplifyMessage(m);

/** The template's text with {{1}}… filled in (blank ones stay visible). Mirrors the server. */
export function fillTemplate(body: string, params: string[]): string {
  return body.replace(/\{\{(\d+)\}\}/g, (m, n) => params[Number(n) - 1]?.trim() || m);
}

/** A fresh key per message: the server sends a key once, however often it is posted. */
export function newSendKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

/** The banner under the title. `{name}` is the assistant's name. */
/** The banner when Sprocket sends one welcome per new chat (the default style). */
export const FIRST_REPLY_MODE_TEXT: Record<ChatMode, string> = {
  off: 'Automatic replies are off: the team answers every chat, and "Waiting for a reply" lists the customers who wrote last.',
  shadow: 'Practice mode: {name} drafts one welcome reply per new chat here. Nothing is sent to customers.',
  allowlist: 'Test mode: {name} sends one welcome reply only to the test numbers. For everyone else it drafts it here.',
  live: '{name} sends ONE welcome reply to each new chat, only if nobody from the team answers first (5 minutes in office hours, at once when closed). After that, the team replies.',
};

/** The banner for the 24-hour AI salesman. `{min}` is how long a team reply keeps it quiet. */
export const SALESMAN_MODE_TEXT: Record<ChatMode, string> = {
  off: 'The AI salesman is switched off. Customers get no automatic reply: the team answers every chat, and "Waiting for a reply" lists the customers who wrote last.',
  shadow: 'Practice mode: the AI salesman only writes drafts here, marked AI. Nothing is sent to customers.',
  allowlist: 'Test mode: the AI salesman replies only to the test numbers. For everyone else it writes a draft here.',
  live: 'The AI salesman answers only when nobody from the team does: it waits {wait} minutes in office hours (30 seconds when closed). If you replied on the chat in the last {min} minutes, it waits {grace} minutes. Press "I\'ll handle this" to keep it out; it comes back after {hours} hours with no team message. Messages it wrote are marked AI.',
};

export const MODE_TEXT: Record<ChatMode, string> = {
  off: '{name} is switched off. Customers get no automatic reply: the team answers every chat, and "Waiting for a reply" lists the customers who wrote last.',
  shadow: 'Practice mode: {name} only writes drafts here. Nothing is sent to customers.',
  allowlist: 'Test mode: {name} replies only to the test numbers. For everyone else it writes a draft here and sends nothing.',
  live: '{name} is replying to customers. Chats marked "Needs a person" are waiting for you.',
};

/** What a reaction (a customer's 👍 on one of our messages) reads as. */
export const reactionText = (emoji: string | undefined): string => `Reacted ${String(emoji || '').trim()}`.trim();

/** A STOP / START that turned WhatsApp messages off or back on (shown, never answered). */
export const OPT_TEXT: Record<string, string> = {
  opt_out: 'Replied STOP: WhatsApp messages to this customer are now off. They can send START to turn them back on.',
  opt_in: 'Replied START: WhatsApp messages to this customer are on again.',
};

/** Messages that are shown but never need an answer, so no "waiting" badge. */
export const isNoAnswerType = (type: string): boolean => type === 'reaction' || type in OPT_TEXT;

/** What a message with no text is, by its WhatsApp type (owner 2026-12-17: all read "Photo or file"). */
export function typeLabel(type: string): string {
  switch (type) {
    case 'image': return 'Photo';
    case 'audio': case 'voice': return 'Voice note';
    case 'video': return 'Video';
    case 'document': return 'File';
    case 'sticker': return 'Sticker';
    case 'location': return 'Shared a location';
    case 'contacts': case 'contact': return 'Shared a contact';
    case 'button': case 'interactive': return 'Tapped a button';
    default: return 'Photo, voice note or file';
  }
}

/** One line for the chat list. */
export function previewText(c: ChatRow): string {
  const p = c.preview;
  if (!p) return '';
  if (p.type === 'reaction') return reactionText(p.text);
  if (OPT_TEXT[p.type]) return p.type === 'opt_out' ? 'Replied STOP (messages off)' : 'Replied START (messages on)';
  const who = p.dir === 'in' ? '' : p.state === 'sent' ? 'Sent: ' : `${STATE_LABEL[p.state] ?? 'Draft'}: `;
  return `${who}${p.text || (p.type !== 'text' ? typeLabel(p.type) : '')}`;
}

/** The text in a message bubble. */
export function messageBody(m: Pick<ChatMessage, 'text' | 'type' | 'media'>): string {
  if (m.type === 'reaction') return reactionText(m.text);
  if (OPT_TEXT[m.type]) return OPT_TEXT[m.type];
  if (m.text) return m.text;
  if (m.type === 'text') return '';
  // A photo / voice note the panel shows needs no caption; anything else it cannot show.
  return m.media ? '' : `${typeLabel(m.type)} (open the Waplify inbox to see it)`;
}

/** Pixels from the bottom that still count as "reading the newest messages". */
export const NEAR_BOTTOM_PX = 120;
export const isNearBottom = (el: { scrollHeight: number; scrollTop: number; clientHeight: number }): boolean =>
  el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_BOTTOM_PX;

/** `piece` put at the caret, replacing any selection; the caret ends after it. Pure, for tests. */
export function insertEmoji(text: string, start: number, end: number, piece: string) {
  const a = Math.max(0, Math.min(start, text.length));
  const b = Math.max(a, Math.min(end, text.length));
  return { text: `${text.slice(0, a)}${piece}${text.slice(b)}`, start: a + piece.length, end: a + piece.length };
}
