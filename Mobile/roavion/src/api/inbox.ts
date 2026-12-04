/**
 * The in-app notification list (backend: GET /app-inbox, POST /app-inbox/read).
 * Signed-in only; the server returns just this customer's rows.
 */
import { api } from './client';
import type { InboxPage } from '../notifications/inboxRules';

export const INBOX_PAGE_SIZE = 20;

export async function fetchInbox(cursor?: string | null, signal?: AbortSignal): Promise<InboxPage> {
  const q = new URLSearchParams({ limit: String(INBOX_PAGE_SIZE) });
  if (cursor) q.set('cursor', cursor);
  const res = await api.get<InboxPage & { success?: boolean }>(`/app-inbox?${q.toString()}`, signal);
  return { items: res.items ?? [], nextCursor: res.nextCursor ?? null, unread: res.unread ?? 0 };
}

/** Mark rows read (or all). Resolves to the server's new unread count. */
export async function markInboxRead(ids: string[] | 'all'): Promise<number> {
  const res = await api.post<{ unread?: number }>('/app-inbox/read', ids === 'all' ? { all: true } : { ids });
  return res.unread ?? 0;
}
