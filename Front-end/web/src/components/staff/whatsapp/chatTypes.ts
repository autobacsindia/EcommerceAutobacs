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
  at: string;
}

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
  owner: { repId: string; name: string; userId: string | null } | null;
}

/** Where a chat's lead opens: the admin's own lead page, else the GTM leads sheet searched by number. */
export function leadHref(lead: ChatLead, phone: string, inAdmin: boolean): string {
  if (inAdmin) return `/admin/leads/${encodeURIComponent(lead.id)}`;
  const qs = new URLSearchParams({ q: phone.replace(/^\+91/, ''), status: 'all' });
  return `/team/leads?${qs}`;
}

export interface ChatPerson { userId: string; name: string; head: boolean }

export interface ReplyTemplate { name: string; body: string; variables: number }
export interface TemplateList { templates: ReplyTemplate[]; reason: string | null }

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
  messages: ChatMessage[];
}
export interface ChatSummary { mode: ChatMode; assistantName: string; needsHuman: number }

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
  if (m.by === 'system') return 'Automatic line';
  return assistantName;
}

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
