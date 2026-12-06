/**
 * Pure rules for the in-app notification list ("Updates") — no React, no native
 * modules, so `npm test` checks them directly.
 *
 * The server (GET /app-inbox) owns the list: one row per order update or
 * back-in-stock alert, newest first, cursor-paginated, with the unread count.
 */
import { routeForNotification } from './pushRules';

export interface InboxItem {
  id: string;
  type: 'order' | 'product';
  title: string;
  body: string;
  url: string;
  orderId: string | null;
  slug: string | null;
  read: boolean;
  createdAt: string;
}

export interface InboxPage {
  items: InboxItem[];
  nextCursor: string | null;
  unread: number;
}

/** Where tapping a row goes — the same allow-list as a tapped push. */
export function routeForInboxItem(item: Pick<InboxItem, 'type' | 'url' | 'orderId' | 'slug'>): string | null {
  return routeForNotification({ type: item.type, url: item.url, orderId: item.orderId ?? undefined, slug: item.slug ?? undefined });
}

/** Badge text: nothing for 0, the number up to 99, then "99+". */
export function badgeLabel(unread: number): string {
  if (!Number.isFinite(unread) || unread <= 0) return '';
  return unread > 99 ? '99+' : String(Math.floor(unread));
}

/**
 * Flatten loaded pages, dropping any row seen twice (a row can shift onto the
 * next page if new updates arrive while the customer scrolls).
 */
export function flattenPages(pages: readonly InboxPage[] | undefined): InboxItem[] {
  const seen = new Set<string>();
  const out: InboxItem[] = [];
  for (const p of pages ?? []) {
    for (const it of p.items ?? []) {
      if (seen.has(it.id)) continue;
      seen.add(it.id);
      out.push(it);
    }
  }
  return out;
}

/** The newest page's unread count is the current one. */
export function unreadFromPages(pages: readonly InboxPage[] | undefined): number {
  return pages?.[0]?.unread ?? 0;
}

/** Locally mark rows read after the server confirmed it (never before). */
export function applyRead(pages: readonly InboxPage[], ids: readonly string[] | 'all', unread: number): InboxPage[] {
  const set = ids === 'all' ? null : new Set(ids);
  return pages.map((p, i) => ({
    ...p,
    unread: i === 0 ? unread : p.unread,
    items: p.items.map((it) => (set === null || set.has(it.id) ? { ...it, read: true } : it)),
  }));
}

/** "Just now", "5 min ago", "3 h ago", "Yesterday", "12 Nov". */
export function relativeTime(iso: string, now: number = Date.now()): string {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const diff = Math.max(0, now - t);
  const min = Math.floor(diff / 60_000);
  if (min < 1) return 'Just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  if (h < 48) return 'Yesterday';
  return new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

/** Section header for a row's day: "Today", "Yesterday", "Earlier". */
export function dayBucket(iso: string, now: number = Date.now()): 'Today' | 'Yesterday' | 'Earlier' {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return 'Earlier';
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  if (t >= start.getTime()) return 'Today';
  if (t >= start.getTime() - 86_400_000) return 'Yesterday';
  return 'Earlier';
}
