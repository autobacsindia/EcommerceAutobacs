/**
 * Customer Instagram chats (RV web Sales inbox → Instagram) — the shapes of
 * GET /staff/instagram-chats (Back-end services/instagram/dmPanelService.js) and the
 * same words as RV web (components/staff/instagram/instagramTypes.ts). Messages have
 * the WhatsApp chats' shape, so the bubble rules in lib/whatsapp are shared.
 * Tested in tests/instagram.test.ts.
 *
 * The server decides who may reply and whether Instagram's 24-hour window is open.
 */
import type { ResolutionEntry, Resolved } from '../api/resolve';
import {
  isAiMessage, reactionText, senderLabel, typeLabel,
  type AiTiming, type ChatHandoff, type ChatMessage, type ChatMode, type ChatOwner,
} from './whatsapp';

export interface InstagramChat {
  id: string;
  name: string;
  username: string | null;
  profileUrl: string | null;
  paused: boolean;
  needsHuman: boolean;
  handoff: ChatHandoff | null;
  lastMessageAt: string;
  owner: ChatOwner | null;
  lead: { id: string; name: string; status: string } | null;
  ai: AiTiming | null;
  canMove: boolean;
  canHide: boolean;
  /** Resolved by the team (`hidden` is then set too). All absent from an older server. */
  resolved?: Resolved | null;
  canResolve?: boolean;
  resolutionLog?: ResolutionEntry[];
  lastInboundAt?: string | null;
  hidden: { at: string; byName: string } | null;
  reply: { allowed: boolean; windowOpen: boolean; windowClosesAt: string | null };
  messages: ChatMessage[];
}

export interface InstagramSummary { mode: ChatMode; assistantName: string; salesWaitMinutes: number; pauseResumeHours: number }
export interface DmSendResult { outcome: string; chat: InstagramChat | null }

export const DMS = '/staff/instagram-chats';
export const dmPath = (id: string) => `${DMS}/${encodeURIComponent(id)}`;

/** Instagram's own greeting or quick reply: neither a person nor our AI. */
const isInstagramAutomatic = (m: Pick<ChatMessage, 'dir' | 'by' | 'staffName'>) => m.dir === 'out' && m.by === 'system' && m.staffName === 'Instagram';

export const writtenByAi = (m: ChatMessage) => isAiMessage(m) && !isInstagramAutomatic(m);
export const whoWrote = (m: ChatMessage, assistantName: string) =>
  (isInstagramAutomatic(m) ? 'Instagram, automatic' : senderLabel(m, assistantName));

/** The text in a bubble. Photos and shared posts are looked at in the Instagram app. */
export function dmBody(m: Pick<ChatMessage, 'text' | 'type'>): string {
  if (m.type === 'deleted') return 'The customer deleted this message.';
  if (m.type === 'reaction') return reactionText(m.text);
  if (m.type === 'opt_out') return 'Wrote STOP: the AI will not write to this customer.';
  if (m.type === 'opt_in') return 'Wrote START: the AI may answer this customer again.';
  if (m.text) return m.text;
  if (m.type === 'story_mention') return 'Mentioned us in their story (open the Instagram app to see it)';
  return `${typeLabel(m.type)} (open the Instagram app to see it)`;
}

/** What the AI does on Instagram, when staff must know it is not answering customers. */
export function modeLine(s: InstagramSummary | undefined): string | null {
  switch (s?.mode) {
    case 'off': return 'The AI is off for Instagram. The team answers every message.';
    case 'shadow': return 'Practice mode: the AI only writes drafts here. Nothing it writes is sent, so please answer the customer.';
    case 'allowlist': return 'Test mode: the AI replies only to our test accounts. For everyone else it writes a draft here, so please answer the customer.';
    default: return null;
  }
}

/** Why there is no reply box, in words — or null when this person may write now. */
export function whyNoReply(chat: Pick<InstagramChat, 'reply' | 'owner'>, off: boolean): string | null {
  if (!chat.reply.allowed) return `This chat is ${chat.owner?.name || 'someone else'}’s. Only they, the GTM head or the admin can reply. Ask the GTM head to move it to you.`;
  if (off) return 'Instagram messages are switched off here. Reply in the Instagram app.';
  if (!chat.reply.windowOpen) return 'More than 24 hours since this customer last wrote, so Instagram does not allow a reply from here. Reply in the Instagram app.';
  return null;
}
export const DM_MAX = 2000;

const HOUR = 3_600_000;
const msLeft = (until: string | null, now: number) => (until ? new Date(until).getTime() - now : 0);
/** "5 h left to reply" / "20 min left to reply" / "Reply time over" (same as RV web's replyTime.ts). */
export function replyTimeText(until: string | null, now = Date.now()): string {
  const left = msLeft(until, now);
  if (!(left > 0)) return 'Reply time over';
  if (left >= HOUR) return `${Math.floor(left / HOUR)} h left to reply`;
  return `${Math.max(1, Math.floor(left / 60_000))} min left to reply`;
}
/** Less than 4 hours left, so it should stand out. */
export const isReplyUrgent = (until: string | null, now = Date.now()): boolean => msLeft(until, now) > 0 && msLeft(until, now) < 4 * HOUR;
