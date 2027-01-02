/** Shapes of /api/staff/instagram-chats (Back-end services/instagram/dmPanelService.js). */
import type { ResolutionEntry, Resolved } from '@/components/staff/leads/ResolveControl';
import {
  isAiMessage, reactionText, senderLabel, typeLabel,
  type AiTiming, type CatchUp, type ChatAway, type ChatHandoff, type ChatMessage, type ChatMode, type ChatOwner,
} from '@/components/staff/whatsapp/chatTypes';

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
  /** Absent from an older server. */
  away?: ChatAway | null;
  catchUp?: CatchUp | null;
  canMove: boolean;
  canHide: boolean;
  /** Absent from an older server. */
  canResolve?: boolean;
  resolutionLog?: ResolutionEntry[];
  resolved?: Resolved | null;
  lastInboundAt?: string | null;
  hidden: { at: string; byName: string } | null;
  reply: { allowed: boolean; windowOpen: boolean; windowClosesAt: string | null };
  messages: ChatMessage[];
}

export interface InstagramSummary { mode: ChatMode; assistantName: string; salesWaitMinutes: number; pauseResumeHours: number }

/** Instagram's own greeting or quick reply: neither a person nor our AI. */
const isInstagramAutomatic = (m: ChatMessage) => m.dir === 'out' && m.by === 'system' && m.staffName === 'Instagram';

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

/** The one line above the chat that says what the AI does here, or null. */
export function modeLine(s: InstagramSummary | undefined): string | null {
  if (!s) return null;
  switch (s.mode) {
    case 'off': return 'The AI is off for Instagram. The team answers every message.';
    case 'shadow': return 'Practice mode: the AI only writes drafts here. Nothing it writes is sent, so please answer the customer.';
    case 'allowlist': return 'Test mode: the AI replies only to our test accounts. For everyone else it writes a draft here, so please answer the customer.';
    default: return null;
  }
}
