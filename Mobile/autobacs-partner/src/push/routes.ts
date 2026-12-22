/**
 * Where a notification tap may take the app. Pure (no React Native imports) so
 * it is tested in tests/push.test.ts.
 *
 * The server's push data is `{ type: 'partner', kind, target }`, the same
 * `target` an item in the Updates tab carries. Only these shapes are accepted;
 * anything else (a crafted payload, a push meant for another app, a future
 * target this build does not know) opens the Updates tab — never a broken or
 * unexpected screen.
 */
import type { UpdateTarget } from '../api/types';

/** Every place a tap can open: an Updates target, or the Updates tab itself. */
export type PushTarget = UpdateTarget | { type: 'updates' };

const OBJECT_ID = /^[a-f\d]{24}$/i;

export function pushTarget(data: unknown): PushTarget | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as { type?: unknown; target?: unknown };
  if (d.type !== 'partner') return null;
  const t = d.target as { type?: unknown; id?: unknown } | null | undefined;
  if (!t || typeof t !== 'object') return { type: 'updates' };
  switch (t.type) {
    case 'listing':
    case 'enquiry':
    case 'quote':
      return typeof t.id === 'string' && OBJECT_ID.test(t.id) ? { type: t.type, id: t.id } : { type: 'updates' };
    case 'payments':
    case 'products':
    case 'profile':
    case 'updates':
      return { type: t.type };
    default:
      return { type: 'updates' };
  }
}

/** The number on the app icon: the Updates tab's unread count, never negative or fractional. */
export function badgeCount(unread: unknown): number {
  const n = typeof unread === 'number' && Number.isFinite(unread) ? Math.floor(unread) : 0;
  return Math.max(0, Math.min(n, 99));
}
