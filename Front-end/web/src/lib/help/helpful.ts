/**
 * Sending and remembering "Was this helpful?" answers (POST /helpful).
 *
 * The browser makes up a random id so the server can count one vote per browser. It is
 * not tied to a person, and nothing else about the visitor is sent. FAQ answers are
 * remembered on the device; a chat answer only for this tab, because each new chat may
 * be rated again.
 */
import apiClient from '@/lib/api';
import { safeLocal, safeSession } from '@/lib/safeStorage';

export const CHAT_ITEMS = { 'chat-rexa': 'Chat with Rexa', 'chat-brian': 'Chat with Brian', 'chat-help-bot': 'Chat with the help bot' } as const;
export type ChatItem = keyof typeof CHAT_ITEMS;
/** A FAQ id (lib/help/faq.ts) or a chat. The server refuses anything it does not know. */
export type HelpfulItem = ChatItem | (string & {});

/** Mirrors HELPFUL_COMMENT_MAX in Back-end/server/config/helpfulFeedback.js. */
export const HELPFUL_COMMENT_MAX = 500;

const VOTER_KEY = 'helpful:voter';
const ANSWERS_KEY = 'helpful:answers';

const isChat = (item: HelpfulItem) => item in CHAT_ITEMS;
const storeFor = (item: HelpfulItem) => (isChat(item) ? safeSession : safeLocal);

// crypto.randomUUID needs https and a recent browser; getRandomValues does not.
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

/** Used when storage is blocked: still one id for as long as the page is open. */
const inMemory: { faq?: string; chat?: string } = {};

function voterFor(item: HelpfulItem): string {
  const slot = isChat(item) ? 'chat' : 'faq';
  const id = storeFor(item).get(VOTER_KEY) || inMemory[slot] || newId();
  inMemory[slot] = id;
  storeFor(item).set(VOTER_KEY, id);
  return id;
}

type Answers = Record<string, boolean>;
const answers = (item: HelpfulItem): Answers => {
  const saved = storeFor(item).getJSON<Answers | null>(ANSWERS_KEY, null);
  return saved && typeof saved === 'object' ? saved : {};
};

/** What this browser answered before, or null. */
export function savedAnswer(item: HelpfulItem): boolean | null {
  const a = answers(item)[item];
  return typeof a === 'boolean' ? a : null;
}

/** Sends one answer. True when the server has it; never throws. */
export async function sendHelpful(item: HelpfulItem, helpful: boolean, comment?: string): Promise<boolean> {
  try {
    await apiClient.post('/helpful', { item, helpful, voter: voterFor(item), ...(comment ? { comment } : {}) });
    storeFor(item).setJSON(ANSWERS_KEY, { ...answers(item), [item]: helpful });
    return true;
  } catch {
    return false;
  }
}

/** A new chat started: it can be rated again, as a new conversation. */
export function forgetChatAnswer(): void {
  safeSession.remove(VOTER_KEY);
  safeSession.remove(ANSWERS_KEY);
  inMemory.chat = undefined;
}
