/**
 * Sprocket, the staff assistant (RV web: /team/sprocket, components/sprocket/sprocketApi.ts),
 * through the panel's own endpoints with the app's Bearer login:
 *
 *   GET  /staff/sprocket/status                 on/off, today's message count
 *   GET  /staff/sprocket/briefing               today's briefing (made on first open, then cached by the server)
 *   POST /staff/sprocket/briefing/refresh {}    a fresh one (counts as one of today's messages)
 *   GET  /staff/sprocket/conversation           my latest chat (kept by the SERVER, not the phone)
 *   POST /staff/sprocket/feedback { conversationId, messageId, feedback: 'up' | 'down' | null }
 *   POST /staff/sprocket/chat/stream { message, conversationId }   one turn, as Server-Sent Events
 *
 * Read only: Sprocket looks things up, it never changes a record. Nothing said
 * in a chat is logged or written to the phone's storage. RV web sends no
 * idempotency key on a chat turn (the server's daily cap and burst limit are
 * the guard), so neither does the app — and a turn is never retried on its own:
 * a retry is a second paid model call.
 */
import type { Http } from './http';
import { parseSse } from '../lib/sprocket';

/** A link Sprocket's tools returned: `type` → a screen for this person; `href` → a fixed RV web path. */
export type SprocketRef = {
  key: string;
  label: string;
  type?: 'order' | 'task' | 'lead';
  id?: string;
  query?: string;
  href?: string;
};

export type SprocketUsage = { used: number; cap: number; remaining: number };

export type SprocketStatus =
  | { enabled: false; message: string }
  | { enabled: true; greeting: string; usage: SprocketUsage };

export type SprocketBriefing =
  | { enabled: false; message: string }
  | { enabled: true; error: string }
  | { enabled: true; text: string; refs: SprocketRef[]; generatedAt: string; cached: boolean };

export type SprocketMessage = {
  id?: string | null;
  role: 'user' | 'assistant';
  text: string;
  refs?: SprocketRef[];
  feedback?: 'up' | 'down' | null;
};

export type SprocketConversation = { conversationId: string | null; messages: SprocketMessage[] };

export type SprocketEvent =
  | { event: 'status'; data: { phase: string } }
  | { event: 'delta'; data: { text: string } }
  | { event: 'tool'; data: { label: string } }
  | { event: 'done'; data: { conversationId: string; messageId: string | null; refs: SprocketRef[]; replaceText?: string; usage: SprocketUsage } }
  | { event: 'error'; data: { message: string; off?: boolean; cap?: boolean } };

/** Exported for tests: the exact paths. */
export const sprocketPaths = {
  status: '/staff/sprocket/status',
  briefing: '/staff/sprocket/briefing',
  refresh: '/staff/sprocket/briefing/refresh',
  conversation: '/staff/sprocket/conversation',
  feedback: '/staff/sprocket/feedback',
  chat: '/staff/sprocket/chat/stream',
};

/** A briefing may take a model call (RV web waits 90 s too). */
const BRIEF_MS = 90_000;

export interface SprocketApi {
  status(): Promise<SprocketStatus>;
  briefing(): Promise<SprocketBriefing>;
  refreshBriefing(): Promise<SprocketBriefing>;
  conversation(): Promise<SprocketConversation>;
  feedback(conversationId: string, messageId: string, feedback: 'up' | 'down' | null): Promise<void>;
  /** One turn. Calls `onEvent` for each event; resolves when the server has finished. */
  chat(body: { message: string; conversationId: string | null }, onEvent: (e: SprocketEvent) => void, signal?: AbortSignal): Promise<void>;
}

export function createSprocketApi(http: Http): SprocketApi {
  return {
    status: () => http.get<SprocketStatus>(sprocketPaths.status),
    briefing: () => http.request<SprocketBriefing>(sprocketPaths.briefing, { timeoutMs: BRIEF_MS }),
    refreshBriefing: () => http.request<SprocketBriefing>(sprocketPaths.refresh, { method: 'POST', body: {}, timeoutMs: BRIEF_MS }),
    conversation: () => http.get<SprocketConversation>(sprocketPaths.conversation),
    feedback: async (conversationId, messageId, feedback) => {
      await http.post(sprocketPaths.feedback, { conversationId, messageId, feedback });
    },
    chat: async (body, onEvent, signal) => {
      let buffer = '';
      await http.stream(sprocketPaths.chat, { message: body.message, conversationId: body.conversationId }, (chunk) => {
        const parsed = parseSse(buffer + chunk);
        buffer = parsed.rest;
        parsed.events.forEach(onEvent);
      }, { signal });
      if (buffer.trim()) parseSse(`${buffer}\n\n`).events.forEach(onEvent);
    },
  };
}
