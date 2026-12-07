/** Shapes of GET /api/staff/whatsapp-chats (Back-end services/rexa/chatPanelService.js). */

export type ChatMode = 'off' | 'shadow' | 'allowlist' | 'live';
export type MessageState = 'pending' | 'answered' | 'skipped' | 'failed' | 'sent' | 'shadow' | 'blocked';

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
  by: 'customer' | 'assistant' | 'system';
  text: string;
  type: string;
  state: MessageState;
  note: string | null;
  tools: string[];
  at: string;
}

export interface ChatRow {
  phone: string;
  name: string;
  paused: boolean;
  needsHuman: boolean;
  handoff: ChatHandoff | null;
  lastMessageAt: string;
  lastInboundAt?: string;
  preview: { dir: 'in' | 'out'; state: MessageState; text: string; type: string } | null;
}

export interface ChatPage { chats: ChatRow[]; nextCursor: string | null }
export interface ChatDetail extends Omit<ChatRow, 'preview' | 'lastInboundAt'> { messages: ChatMessage[] }
export interface ChatSummary { mode: ChatMode; assistantName: string; needsHuman: number }

/** What staff read on a message that is not a plain sent / received one. */
export const STATE_LABEL: Record<string, string> = {
  shadow: 'Draft, not sent',
  blocked: 'Held back, not sent',
  failed: 'Not delivered',
  skipped: 'No automatic reply',
  pending: 'Waiting',
};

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
