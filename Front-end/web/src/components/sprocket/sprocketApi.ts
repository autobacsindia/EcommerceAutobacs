import apiClient from '@/lib/api-client';
import { API_BASE_URL } from '@/lib/http/fetchConfig';
import { tokenManager } from '@/lib/http/tokenManager';
import type { EntityType } from '@/lib/entityLinks';

/**
 * Sprocket's API (/staff/sprocket/*). Reads go through the JSON client; the
 * chat turn is a streamed POST (Server-Sent Events), read with fetch because
 * EventSource cannot POST or send the CSRF header.
 */

/** A link Sprocket's tools returned. `type` → a panel page for this viewer; `href` → a fixed path. */
export type SprocketRef = {
  key: string;
  label: string;
  type?: Extract<EntityType, 'order' | 'task' | 'lead'>;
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
  /** When the server saved it (ISO). */
  at?: string;
  /** 'call' when it was asked in Call mode (absent for a normal chat answer). */
  mode?: 'call';
};

/** 'call' = the executive is on a live customer call: a short read-out answer. */
export type SprocketMode = 'chat' | 'call';

export type SprocketConversation = { conversationId: string | null; messages: SprocketMessage[] };

export const getStatus = () => apiClient.get<SprocketStatus>('/staff/sprocket/status');
// A briefing may take a model call: wait longer, and never auto-retry (a retry is a second paid call).
const BRIEF = { timeout: 90_000, retries: 0 } as const;
export const getBriefing = () => apiClient.get<SprocketBriefing>('/staff/sprocket/briefing', BRIEF);
export const refreshBriefing = () => apiClient.post<SprocketBriefing>('/staff/sprocket/briefing/refresh', {}, BRIEF);
export const getConversation = () => apiClient.get<SprocketConversation>('/staff/sprocket/conversation');
export const sendFeedback = (conversationId: string, messageId: string, feedback: 'up' | 'down' | null) =>
  apiClient.post<{ success: boolean }>('/staff/sprocket/feedback', { conversationId, messageId, feedback });

export type StreamEvent =
  | { event: 'status'; data: { phase: string } }
  | { event: 'delta'; data: { text: string } }
  | { event: 'tool'; data: { label: string } }
  | { event: 'done'; data: { conversationId: string; messageId: string | null; refs: SprocketRef[]; replaceText?: string; usage: SprocketUsage; mode?: SprocketMode } }
  | { event: 'error'; data: { message: string; off?: boolean; cap?: boolean } };

/**
 * Splits a Server-Sent Events buffer into complete events; returns the
 * unfinished tail to keep for the next chunk. Comment lines (": ping") are skipped.
 */
export function parseSse(buffer: string): { events: StreamEvent[]; rest: string } {
  const blocks = buffer.split('\n\n');
  const rest = blocks.pop() ?? '';
  const events: StreamEvent[] = [];
  for (const block of blocks) {
    let name = '';
    let data = '';
    for (const line of block.split('\n')) {
      if (line.startsWith('event: ')) name = line.slice(7).trim();
      else if (line.startsWith('data: ')) data += line.slice(6);
    }
    if (!name || !data) continue;
    try {
      events.push({ event: name, data: JSON.parse(data) } as StreamEvent);
    } catch {
      /* a malformed event is skipped, never fatal */
    }
  }
  return { events, rest };
}

/** Sends one message and calls `onEvent` for each streamed event. Resolves when the stream ends. */
export async function streamChat(
  body: { message: string; conversationId?: string | null; mode?: SprocketMode },
  onEvent: (e: StreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  await tokenManager.ensureCsrfToken();
  const headers = { ...(tokenManager.getHeaders() as Record<string, string>), Accept: 'text/event-stream' };
  const res = await fetch(`${API_BASE_URL}/staff/sprocket/chat/stream`, {
    method: 'POST', headers, credentials: 'include', body: JSON.stringify(body), signal,
  });
  if (!res.ok || !res.body) {
    const payload = await res.json().catch(() => ({}));
    const message = res.status === 401
      ? 'Your session ended. Please sign in again.'
      : (payload as { message?: string })?.message || 'Sprocket could not answer just now. Please try again.';
    onEvent({ event: 'error', data: { message } });
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parsed = parseSse(buffer);
    buffer = parsed.rest;
    parsed.events.forEach(onEvent);
  }
  if (buffer.trim()) parseSse(`${buffer}\n\n`).events.forEach(onEvent);
}

// ── business facts sheet (admin only) ─────────────────────────────────────────

export type FactTopic = 'delivery' | 'cod' | 'returns' | 'warranty' | 'fitting' | 'store' | 'payment' | 'gst' | 'other';

export type SprocketFact = {
  id: string;
  topic: FactTopic;
  question: string;
  answer: string;
  ownerTeam: string;
  lastCheckedAt: string;
  active: boolean;
  updatedAt?: string;
};

export type SprocketFactInput = Pick<SprocketFact, 'topic' | 'question' | 'answer' | 'ownerTeam'> & { active?: boolean };

export type SprocketFactsSheet = {
  facts: SprocketFact[];
  topics: { value: FactTopic; label: string }[];
  max: number;
  staleDays: number;
};

export const getFacts = () => apiClient.get<SprocketFactsSheet>('/staff/sprocket/facts');
export const createFact = (body: SprocketFactInput) =>
  apiClient.post<{ fact: SprocketFact }>('/staff/sprocket/facts', body, { retries: 0 });
export const updateFact = (id: string, body: Partial<SprocketFactInput>) =>
  apiClient.put<{ fact: SprocketFact }>(`/staff/sprocket/facts/${encodeURIComponent(id)}`, body, { retries: 0 });
export const markFactChecked = (id: string) =>
  apiClient.post<{ fact: SprocketFact }>(`/staff/sprocket/facts/${encodeURIComponent(id)}/checked`, {}, { retries: 0 });
export const deleteFact = (id: string) =>
  apiClient.delete<{ success: boolean }>(`/staff/sprocket/facts/${encodeURIComponent(id)}`, { retries: 0 });
