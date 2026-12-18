import { API_BASE_URL } from '@/lib/http/fetchConfig';
import { tokenManager } from '@/lib/http/tokenManager';
import { parseSse } from '@/lib/http/parseSse';
import type { PersonaId } from './rexaCharacter';

/**
 * Rexa's API (/rexa/*). Same SSE shape and parser as Sprocket. Every price shown
 * comes from a `cards` event, which the server builds from the catalogue read —
 * the model's text never carries a price the browser has to trust.
 */

export type RexaCard = {
  id: string;
  name: string;
  brand: string | null;
  price: number;
  mrp: number | null;
  stock: 'in' | 'low' | 'out' | 'backorder' | null;
  href: string;
  image: string | null;
};

/** "See all" — the store's own search page for what Rexa looked up. */
export type RexaMore = { href: string; total: number | null };

/** Only ever a link into our own search page. */
export function safeMore(more: unknown): RexaMore | null {
  const m = more as Partial<RexaMore> | null | undefined;
  if (!m || typeof m.href !== 'string' || !m.href.startsWith('/products/search?q=')) return null;
  const total = typeof m.total === 'number' && Number.isFinite(m.total) && m.total > 0 ? Math.floor(m.total) : null;
  return { href: m.href, total };
}

export type RexaOrderLink = { ref: string; href: string };

export type RexaStatus = { enabled: boolean; signedIn: boolean; firstName?: string | null };

export type RexaEvent =
  | { event: 'status'; data: { phase: 'thinking' | 'looking'; tool?: string } }
  | { event: 'delta'; data: { text: string } }
  | { event: 'replace'; data: { text: string } }
  | { event: 'cards'; data: { products: RexaCard[]; more?: RexaMore } }
  | { event: 'orders'; data: { orders: RexaOrderLink[] } }
  | { event: 'actions'; data: { team: boolean; signIn: boolean } }
  | { event: 'done'; data: { mood: 'happy' | 'sorry'; remaining?: number; persona?: PersonaId } }
  | { event: 'error'; data: { code: string; message: string } };

export type HistoryTurn = { role: 'user' | 'assistant'; text: string };

export async function getRexaStatus(signal?: AbortSignal): Promise<RexaStatus> {
  const res = await fetch(`${API_BASE_URL}/rexa/status`, { credentials: 'include', signal });
  if (!res.ok) return { enabled: false, signedIn: false };
  const body = (await res.json().catch(() => ({}))) as Partial<RexaStatus>;
  return { enabled: body.enabled === true, signedIn: body.signedIn === true, firstName: body.firstName ?? null };
}

/** Sends one question; calls `onEvent` per streamed event. Resolves when the stream ends. */
export async function streamRexa(
  /** persona: which character answers ('rexa' | 'brian'); the server checks it against its allowlist. */
  body: { message: string; history: HistoryTurn[]; persona?: PersonaId },
  onEvent: (e: RexaEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  await tokenManager.ensureCsrfToken();
  const headers = { ...(tokenManager.getHeaders() as Record<string, string>), Accept: 'text/event-stream' };
  const res = await fetch(`${API_BASE_URL}/rexa/chat/stream`, {
    method: 'POST', headers, credentials: 'include', body: JSON.stringify(body), signal,
  });
  if (!res.ok || !res.body) {
    const payload = (await res.json().catch(() => ({}))) as { message?: string };
    const message = res.status === 429
      ? 'Rexa needs a short breather. Try again in a minute.'
      : payload?.message || 'Rexa could not answer just now. Please try again.';
    onEvent({ event: 'error', data: { code: String(res.status), message } });
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parsed = parseSse<RexaEvent>(buffer);
    buffer = parsed.rest;
    parsed.events.forEach(onEvent);
  }
  if (buffer.trim()) parseSse<RexaEvent>(`${buffer}\n\n`).events.forEach(onEvent);
}
