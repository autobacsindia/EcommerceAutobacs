/** Shapes of GET /api/staff/whatsapp-chats (Back-end services/rexa/chatPanelService.js). */

export type ChatMode = 'off' | 'shadow' | 'allowlist' | 'live';
export type MessageState = 'pending' | 'answered' | 'skipped' | 'failed' | 'sent' | 'shadow' | 'blocked' | 'sending';

export interface ChatHandoff {
  reason: string;
  label: string;
  summary: string;
  at: string | null;
  leadId: string | null;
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
  at: string;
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
  preview: { dir: 'in' | 'out'; state: MessageState; text: string; type: string } | null;
}

export interface ChatPage { chats: ChatRow[]; nextCursor: string | null }
export interface ChatDetail extends Omit<ChatRow, 'preview' | 'lastInboundAt'> {
  lastInboundAt?: string | null;
  lead?: ChatLead | null;
  /** The GTM head / admin may move the chat to someone else. */
  canMove?: boolean;
  reply?: ChatReplyState;
  /** Sprocket's one welcome reply to this chat (AI_REPLY_STYLE=first_reply). */
  firstReply?: FirstReply | null;
  /** The language the customer writes in, from their recent messages (null = not known). */
  customerLanguage?: { code: string; name: string | null } | null;
  messages: ChatMessage[];
}
export type ReplyStyle = 'first_reply' | 'every_message' | 'salesman';
export interface ChatSummary { mode: ChatMode; style?: ReplyStyle; humanActiveMinutes?: number; assistantName: string; needsHuman: number }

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
  if (m.by === 'system') return 'AI · automatic line';
  return `AI · ${assistantName}`;
}

/** Written by the AI (or its fixed fallback line), not by a person. */
export const isAiMessage = (m: Pick<ChatMessage, 'dir' | 'by'>): boolean =>
  m.dir === 'out' && (m.by === 'assistant' || m.by === 'system');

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
  off: 'Automatic replies are off. Customers get no welcome message.',
  shadow: 'Practice mode: {name} drafts one welcome reply per new chat here. Nothing is sent to customers.',
  allowlist: 'Test mode: {name} sends one welcome reply only to the test numbers. For everyone else it drafts it here.',
  live: '{name} sends ONE welcome reply to each new chat, only if nobody from the team answers first (5 minutes in office hours, at once when closed). After that, the team replies.',
};

/** The banner for the 24-hour AI salesman. `{min}` is how long a team reply keeps it quiet. */
export const SALESMAN_MODE_TEXT: Record<ChatMode, string> = {
  off: 'The AI salesman is switched off. Customers get no automatic reply.',
  shadow: 'Practice mode: the AI salesman only writes drafts here, marked AI. Nothing is sent to customers.',
  allowlist: 'Test mode: the AI salesman replies only to the test numbers. For everyone else it writes a draft here.',
  live: 'The AI salesman answers customers when no one from the team is on the chat: after 5 minutes in office hours, at once when closed. When you reply here it stays quiet for {min} minutes. Messages it wrote are marked AI.',
};

export const MODE_TEXT: Record<ChatMode, string> = {
  off: '{name} is switched off. Customers get no automatic reply.',
  shadow: 'Practice mode: {name} only writes drafts here. Nothing is sent to customers.',
  allowlist: 'Test mode: {name} replies only to the test numbers. For everyone else it writes a draft here and sends nothing.',
  live: '{name} is replying to customers. Chats marked "Needs a person" are waiting for you.',
};

/** One line for the chat list. */
export function previewText(c: ChatRow): string {
  const p = c.preview;
  if (!p) return '';
  const who = p.dir === 'in' ? '' : p.state === 'sent' ? 'Sent: ' : `${STATE_LABEL[p.state] ?? 'Draft'}: `;
  return `${who}${p.text || (p.type !== 'text' ? 'Photo, voice note or file' : '')}`;
}
