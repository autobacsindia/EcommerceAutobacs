/**
 * Customer WhatsApp chats (RV web /team/whatsapp-chats) — the shapes of
 * GET /staff/whatsapp-chats (Back-end services/rexa/chatPanelService.js) and the
 * pure rules the phone shares with RV web (components/staff/whatsapp/chatTypes.ts):
 * labels, the 24-hour reply window, which reply box to show, the send key, and
 * grouping bubbles by day. No React here, so it is all tested
 * (tests/whatsapp.test.ts).
 *
 * The server decides everything that matters — who may reply, whether the
 * 24-hour window is open, whether the customer said STOP — and refuses a send
 * that breaks a rule. The phone only shows the server's answer.
 */
import type { ResolutionEntry, Resolved } from '../api/resolve';

export type ChatMode = 'off' | 'shadow' | 'allowlist' | 'live';
export type ReplyStyle = 'first_reply' | 'every_message' | 'salesman';
export type MessageState = 'pending' | 'answered' | 'skipped' | 'failed' | 'sent' | 'shadow' | 'blocked' | 'sending';

export interface ChatHandoff { reason: string; label: string; summary: string; at: string | null; leadId: string | null }
export interface MessageTranslation { text: string; lang: string; language: string | null }

export interface ChatMessage {
  id: string;
  dir: 'in' | 'out';
  by: 'customer' | 'assistant' | 'system' | 'staff';
  text: string;
  type: string;
  state: MessageState;
  note: string | null;
  tools: string[];
  staffName?: string | null;
  template?: string | null;
  translation?: MessageTranslation | null;
  media?: { mime: string | null } | null;
  at: string;
}

export interface ChatReplyState {
  allowed: boolean;
  /** Free text only within 24 hours of the customer's last message (the server's windowOpen). */
  windowOpen: boolean;
  windowClosesAt: string | null;
  optedOut: boolean;
}

export interface ChatLead {
  id: string;
  name: string;
  status: string;
  channel?: 'website' | 'whatsapp';
  owner: { repId: string; name: string; userId: string | null } | null;
}

export interface ChatOwner { id: string; name: string }
export interface ChatPerson { userId: string; name: string; head: boolean }

export interface ChatRow {
  phone: string;
  name: string;
  owner?: ChatOwner | null;
  paused: boolean;
  needsHuman: boolean;
  handoff: ChatHandoff | null;
  lastMessageAt: string;
  lastInboundAt?: string;
  hidden?: boolean;
  preview: { dir: 'in' | 'out'; state: MessageState; text: string; type: string } | null;
}

export interface ChatPage { chats: ChatRow[]; nextCursor: string | null }

export interface FirstReply {
  state: 'scheduled' | 'claimed' | 'sending' | 'sent' | 'skipped' | 'shadow' | 'failed';
  dueAt: string | null;
  at: string | null;
  note: string | null;
}
export interface AiTiming { replyAt: string | null; why: 'wait' | 'grace' | null; pauseEndsAt: string | null }

export interface ChatDetail extends Omit<ChatRow, 'preview' | 'lastInboundAt' | 'hidden'> {
  lastInboundAt?: string | null;
  lead?: ChatLead | null;
  canMove?: boolean;
  hidden?: { at: string; byName: string } | null;
  canHide?: boolean;
  /** Resolved by the team (`hidden` is then set too). All absent from an older server. */
  resolved?: Resolved | null;
  canResolve?: boolean;
  resolutionLog?: ResolutionEntry[];
  reply?: ChatReplyState;
  firstReply?: FirstReply | null;
  ai?: AiTiming | null;
  customerLanguage?: { code: string; name: string | null } | null;
  messages: ChatMessage[];
}

export interface ChatSummary {
  mode: ChatMode;
  style?: ReplyStyle;
  humanActiveMinutes?: number;
  assistantName: string;
  needsHuman: number;
  salesWaitMinutes?: number;
  humanGraceMinutes?: number;
  pauseResumeHours?: number;
}

export interface ReplyTemplate { name: string; body: string; variables: number }
export interface UnavailableTemplate { name: string; why: string }
export interface TemplateList { templates: ReplyTemplate[]; unavailable?: UnavailableTemplate[]; fetchedAt?: string | null; reason: string | null }

export type TranslateResult = { alreadyEnglish: true } | { translation: MessageTranslation };

/** 200: sent / shadow (practice mode) / duplicate (that key was already sent). */
export interface SendResult { outcome: 'sent' | 'shadow' | 'duplicate' | 'failed'; chat: ChatDetail | null }

export type ChatFilter = 'all' | 'mine' | 'needs_human' | 'hidden' | 'resolved';

// ── paths (the same endpoints RV web calls) ─────────────────────────────────

export const CHATS = '/staff/whatsapp-chats';
const enc = encodeURIComponent;

export function chatListPath(o: { filter?: ChatFilter; q?: string; cursor?: string | null }): string {
  const qs = new URLSearchParams();
  if (o.filter && o.filter !== 'all') qs.set('filter', o.filter);
  if (o.q?.trim()) qs.set('q', o.q.trim());
  if (o.cursor) qs.set('cursor', o.cursor);
  const s = qs.toString();
  return s ? `${CHATS}?${s}` : CHATS;
}
export const chatPath = (phone: string) => `${CHATS}/${enc(phone)}`;
/** The photo on a message, streamed through our API (never Waplify's link). A path on the API host. */
export const mediaPath = (phone: string, messageId: string) => `/api/v1${chatPath(phone)}/messages/${enc(messageId)}/media`;

// ── labels (the same words as RV web) ───────────────────────────────────────

export function mediaKind(m: Pick<ChatMessage, 'type' | 'media'>): 'image' | 'audio' | 'video' | 'file' | null {
  if (!m.media) return null;
  const mime = m.media.mime || '';
  if (mime.startsWith('image/') || (!mime && (m.type === 'image' || m.type === 'sticker'))) return 'image';
  if (mime.startsWith('audio/') || (!mime && (m.type === 'audio' || m.type === 'voice'))) return 'audio';
  if (mime.startsWith('video/') || (!mime && m.type === 'video')) return 'video';
  return 'file';
}

/**
 * The files the phone may open: documents only. Anything else a customer sends
 * (an app, a script, an unknown type) is never handed to the phone.
 */
const OPENABLE: Record<string, string> = {
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-powerpoint': 'ppt',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
};
/** How to save and open the file on this message, or null when the phone should not. */
export function openableFile(m: Pick<ChatMessage, 'id' | 'type' | 'media'>): { mime: string; name: string } | null {
  if (mediaKind(m) !== 'file') return null;
  const mime = (m.media?.mime ?? '').split(';')[0].trim().toLowerCase();
  const ext = Object.hasOwn(OPENABLE, mime) ? OPENABLE[mime] : '';
  return ext ? { mime, name: `whatsapp-${m.id.replace(/[^\w-]/g, '').slice(-24) || 'file'}.${ext}` } : null;
}

/** What the phone says about media it cannot play (the app adds no native audio/video player). */
export function mediaNote(kind: 'audio' | 'video' | 'file'): string {
  if (kind === 'audio') return 'Voice note. Open the chat on RV web to play it.';
  if (kind === 'video') return 'Video. Open the chat on RV web to play it.';
  return 'File. Open the chat on RV web to see it.';
}

export const REPLY_LANGUAGES: readonly { code: string; name: string }[] = [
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

export function defaultReplyLanguage(lang: { code: string } | null | undefined): string {
  return lang && REPLY_LANGUAGES.some((l) => l.code === lang.code) ? lang.code : '';
}

export const canTranslate = (m: ChatMessage): boolean => !!m.text?.trim() && !m.text.startsWith('[Sent from the Waplify inbox');

export const STATE_LABEL: Record<string, string> = {
  shadow: 'Draft, not sent',
  blocked: 'Held back, not sent',
  failed: 'Not delivered',
  skipped: 'No automatic reply',
  pending: 'Waiting',
  sending: 'Sending…',
};

const isWaplifyMessage = (m: Pick<ChatMessage, 'dir' | 'by' | 'staffName'>): boolean =>
  m.dir === 'out' && m.by === 'system' && m.staffName === 'Waplify';

export const isAiMessage = (m: Pick<ChatMessage, 'dir' | 'by' | 'staffName'>): boolean =>
  m.dir === 'out' && (m.by === 'assistant' || m.by === 'system') && !isWaplifyMessage(m);

export function senderLabel(m: ChatMessage, assistantName: string): string {
  if (m.dir === 'in') return 'Customer';
  if (m.by === 'staff') return m.staffName || 'Team';
  if (isWaplifyMessage(m)) return 'Waplify';
  if (m.by === 'system') return 'AI · automatic line';
  return `AI · ${assistantName}`;
}

export const isNoAnswerType = (type: string): boolean => type === 'reaction' || type in OPT_TEXT;

/** The small tag on a bubble that is not a plain sent / received message, or ''. */
export function stateTag(m: Pick<ChatMessage, 'dir' | 'state' | 'type'>): string {
  if (m.dir === 'out') return m.state === 'sent' ? '' : STATE_LABEL[m.state] ?? m.state;
  if (isNoAnswerType(m.type) || m.state === 'answered' || m.state === 'pending') return '';
  return STATE_LABEL[m.state] ?? m.state;
}

/** How a bubble looks: received, sent, refused / failed, or a draft. */
export function bubbleTone(m: Pick<ChatMessage, 'dir' | 'state'>): 'in' | 'sent' | 'bad' | 'draft' {
  if (m.dir === 'in') return 'in';
  if (m.state === 'sent') return 'sent';
  if (m.state === 'blocked' || m.state === 'failed') return 'bad';
  return 'draft';
}

/** The template's text with {{1}}… filled in (blank ones stay visible). Mirrors the server. */
export function fillTemplate(body: string, params: string[]): string {
  return body.replace(/\{\{(\d+)\}\}/g, (m, n) => params[Number(n) - 1]?.trim() || m);
}

export const reactionText = (emoji: string | undefined): string => `Reacted ${String(emoji || '').trim()}`.trim();

export const OPT_TEXT: Record<string, string> = {
  opt_out: 'Replied STOP: WhatsApp messages to this customer are now off. They can send START to turn them back on.',
  opt_in: 'Replied START: WhatsApp messages to this customer are on again.',
};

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

export function previewText(c: Pick<ChatRow, 'preview'>): string {
  const p = c.preview;
  if (!p) return '';
  if (p.type === 'reaction') return reactionText(p.text);
  if (OPT_TEXT[p.type]) return p.type === 'opt_out' ? 'Replied STOP (messages off)' : 'Replied START (messages on)';
  const who = p.dir === 'in' ? '' : p.state === 'sent' ? 'Sent: ' : `${STATE_LABEL[p.state] ?? 'Draft'}: `;
  return `${who}${p.text || (p.type !== 'text' ? typeLabel(p.type) : '')}`;
}

export function messageBody(m: Pick<ChatMessage, 'text' | 'type' | 'media'>): string {
  if (m.type === 'reaction') return reactionText(m.text);
  if (OPT_TEXT[m.type]) return OPT_TEXT[m.type];
  if (m.text) return m.text;
  if (m.type === 'text') return '';
  return m.media ? '' : `${typeLabel(m.type)} (open the Waplify inbox to see it)`;
}

/** A hand-over (refund, complaint…) is the reason only if nothing came in after it. */
export function handedOver(c: Pick<ChatRow, 'handoff' | 'lastInboundAt'>): boolean {
  if (!c.handoff?.at) return false;
  return !c.lastInboundAt || new Date(c.handoff.at).getTime() >= new Date(c.lastInboundAt).getTime();
}

/** The red line on a list row, or '' when nobody is waiting. */
export function waitingLabel(c: Pick<ChatRow, 'needsHuman' | 'handoff' | 'lastInboundAt'>): string {
  if (!c.needsHuman) return '';
  return handedOver(c) && c.handoff ? `Needs a person: ${c.handoff.label}` : 'Waiting for a reply';
}

export function emptyText(filter: ChatFilter, search: string): string {
  if (search) return `No chat matches "${search}".`;
  if (filter === 'hidden') return 'No hidden chats.';
  if (filter === 'resolved') return 'No resolved chats.';
  if (filter === 'needs_human') return 'No customer is waiting for a reply.';
  if (filter === 'mine') return 'No chats are yours yet.';
  return 'No customer chats yet.';
}

// ── the assistant's banners ─────────────────────────────────────────────────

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

export const mmss = (ms: number): string => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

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

const FIRST_REPLY_MODE_TEXT: Record<ChatMode, string> = {
  off: 'Automatic replies are off: the team answers every chat, and "Waiting for a reply" lists the customers who wrote last.',
  shadow: 'Practice mode: {name} drafts one welcome reply per new chat here. Nothing is sent to customers.',
  allowlist: 'Test mode: {name} sends one welcome reply only to the test numbers. For everyone else it drafts it here.',
  live: '{name} sends ONE welcome reply to each new chat, only if nobody from the team answers first (5 minutes in office hours, at once when closed). After that, the team replies.',
};
const SALESMAN_MODE_TEXT: Record<ChatMode, string> = {
  off: 'The AI salesman is switched off. Customers get no automatic reply: the team answers every chat, and "Waiting for a reply" lists the customers who wrote last.',
  shadow: 'Practice mode: the AI salesman only writes drafts here, marked AI. Nothing is sent to customers.',
  allowlist: 'Test mode: the AI salesman replies only to the test numbers. For everyone else it writes a draft here.',
  live: 'The AI salesman answers only when nobody from the team does: it waits {wait} minutes in office hours (30 seconds when closed). If you replied on the chat in the last {min} minutes, it waits {grace} minutes. Press "I\'ll handle this" to keep it out; it comes back after {hours} hours with no team message. Messages it wrote are marked AI.',
};
const MODE_TEXT: Record<ChatMode, string> = {
  off: '{name} is switched off. Customers get no automatic reply: the team answers every chat, and "Waiting for a reply" lists the customers who wrote last.',
  shadow: 'Practice mode: {name} only writes drafts here. Nothing is sent to customers.',
  allowlist: 'Test mode: {name} replies only to the test numbers. For everyone else it writes a draft here and sends nothing.',
  live: '{name} is replying to customers. Chats marked "Needs a person" are waiting for you.',
};

/** The banner over the chat list, with the server's numbers filled in. null before the summary loads. */
export function modeBanner(s: ChatSummary | undefined): { text: string; live: boolean } | null {
  if (!s?.mode) return null;
  const style = s.style ?? 'every_message';
  const table = style === 'first_reply' ? FIRST_REPLY_MODE_TEXT : style === 'salesman' ? SALESMAN_MODE_TEXT : MODE_TEXT;
  const name = s.assistantName || 'The assistant';
  const text = (table[s.mode] ?? s.mode)
    .replace('{name}', name)
    .replace('{min}', String(s.humanActiveMinutes ?? 30))
    .replace('{wait}', String(s.salesWaitMinutes ?? 3))
    .replace('{grace}', String(s.humanGraceMinutes ?? 10))
    .replace('{hours}', String(s.pauseResumeHours ?? 2));
  return { text, live: s.mode === 'live' };
}

/**
 * The Pause / Resume button, as RV web shows it: never when the AI is off; only
 * for someone who may reply; in first-reply style only while the one welcome is
 * still scheduled. null = no button.
 */
export function pauseButton(chat: Pick<ChatDetail, 'paused' | 'reply' | 'firstReply'>, style: ReplyStyle, aiOff: boolean, name: string):
  { action: 'pause' | 'resume'; label: string } | null {
  if (aiOff || !chat.reply?.allowed) return null;
  if (style === 'first_reply') {
    if (chat.firstReply?.state !== 'scheduled' || chat.paused) return null;
    return { action: 'pause', label: `Don't send ${name}'s welcome reply` };
  }
  return chat.paused ? { action: 'resume', label: `Give back to ${name}` } : { action: 'pause', label: "I'll handle this (pause AI)" };
}

// ── the reply box ───────────────────────────────────────────────────────────

/**
 * Which reply box to show. The server's `reply` decides: STOP → nothing can be
 * sent; not allowed → whose chat it is; inside 24 hours → free text or a photo;
 * after → an approved template only. No `reply` (older server) → none.
 */
export type Composer = 'none' | 'opted_out' | 'not_allowed' | 'free' | 'template';
export function composerFor(reply: ChatReplyState | undefined): Composer {
  if (!reply) return 'none';
  if (reply.optedOut) return 'opted_out';
  if (!reply.allowed) return 'not_allowed';
  return reply.windowOpen ? 'free' : 'template';
}

export const TEXT_MAX = 4096;
export const CAPTION_MAX = 1024;

/** A template is ready once every blank {{n}} is filled. */
export function templateReady(t: ReplyTemplate | null, params: string[]): boolean {
  return !!t && params.length === t.variables && params.every((p) => !!p.trim());
}

/** May Send be pressed? Never while a send is in flight (one press = one message). */
export function canSend(o: {
  composer: Composer; sending: boolean; text: string; hasPhoto: boolean;
  template: ReplyTemplate | null; params: string[];
}): boolean {
  if (o.sending) return false;
  if (o.composer === 'free') {
    if (o.hasPhoto) return o.text.length <= CAPTION_MAX;
    return !!o.text.trim() && o.text.length <= TEXT_MAX;
  }
  if (o.composer === 'template') return templateReady(o.template, o.params);
  return false;
}

export const OUTCOME_NOTE: Record<string, string> = {
  shadow: 'Saved as a draft. WhatsApp is in practice mode, so nothing was sent.',
  duplicate: 'Already sent.',
};

/**
 * After a send failed. The send key (the server sends one key once, however
 * often it is posted) is used up as soon as the server ANSWERED; a request that
 * never got an answer (status 0: no signal, timeout) keeps its key, so pressing
 * Send again cannot send twice. `checking`: WhatsApp was slow and the message may
 * still go out — clear the box (so one more press cannot send it again) and say so.
 */
export function afterSendError(e: { status?: number; message?: string; extra?: Record<string, unknown> } | null | undefined):
  { newKey: boolean; checking: boolean; note: string } {
  const status = typeof e?.status === 'number' ? e.status : 0;
  const checking = e?.extra?.checking === true;
  return {
    newKey: status > 0,
    checking,
    note: checking ? (e?.message || 'WhatsApp was slow to answer. Checking whether it went out.') : '',
  };
}

// ── bubbles ─────────────────────────────────────────────────────────────────

const istDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

/** "Today", "Yesterday", else "17 Dec 2026" — the day line between bubbles (India time). */
export function dayLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = istDay(d);
  if (day === istDay(now)) return 'Today';
  if (day === istDay(new Date(now.getTime() - 86_400_000))) return 'Yesterday';
  return d.toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
}

export type DayGroup = { day: string; label: string; items: { m: ChatMessage; first: boolean }[] };

/**
 * Messages in order, split into days (India time), each marked `first` when it
 * starts a run from the same side and sender — only the first bubble of a run
 * shows who wrote it, like WhatsApp.
 */
export function groupByDay(messages: ChatMessage[], now = new Date()): DayGroup[] {
  const out: DayGroup[] = [];
  let prev: ChatMessage | null = null;
  for (const m of messages) {
    const d = new Date(m.at);
    const day = Number.isNaN(d.getTime()) ? '' : istDay(d);
    let group = out[out.length - 1];
    if (!group || group.day !== day) {
      group = { day, label: dayLabel(m.at, now), items: [] };
      out.push(group);
      prev = null;
    }
    const sameRun = !!prev && prev.dir === m.dir && prev.by === m.by && (prev.staffName ?? '') === (m.staffName ?? '');
    group.items.push({ m, first: !sameRun });
    prev = m;
  }
  return out;
}
