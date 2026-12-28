/**
 * Pure helpers for the notification list (bell screen). No React, no native
 * modules — tested in tests/notifications.test.ts.
 *
 * Read state is NOT money, so the list may mark a row read the moment it is
 * tapped (optimistic) and reconcile with the server's unread count after.
 */
import type { AppNotification, NotificationPage } from '../api/types';
import { addDays, istDate } from '../lib/dates';
import type { IconName, Tone } from '../ui';

/** The bell / tab badge text: nothing for 0, "99+" past 99. */
export function badgeLabel(n: number | null | undefined): string | null {
  if (!n || n < 1 || !Number.isFinite(n)) return null;
  return n > 99 ? '99+' : String(Math.floor(n));
}

/** Pages with these ids (or all, for null) marked read — for an optimistic update. */
export function markPagesRead(pages: NotificationPage[], ids: string[] | null): NotificationPage[] {
  const hit = ids ? new Set(ids) : null;
  return pages.map((p) => ({
    ...p,
    items: p.items.map((n) => (!n.read && (!hit || hit.has(n.id)) ? { ...n, read: true } : n)),
  }));
}

/** How many unread rows in `ids` are actually unread in the loaded pages. */
export function unreadAmong(pages: NotificationPage[], ids: string[] | null): number {
  const hit = ids ? new Set(ids) : null;
  let n = 0;
  for (const p of pages) for (const x of p.items) if (!x.read && (!hit || hit.has(x.id))) n += 1;
  return n;
}

export type Section = { title: string; data: AppNotification[] };

/** "Today", "Yesterday", "Earlier" by the IST calendar day — like Slack's activity list. */
export function sectionsByDay(items: AppNotification[], now: number = Date.now()): Section[] {
  const today = istDate(now);
  const yesterday = addDays(today, -1);
  const out: Section[] = [];
  const push = (title: string, n: AppNotification) => {
    const last = out[out.length - 1];
    if (last?.title === title) last.data.push(n);
    else out.push({ title, data: [n] });
  };
  for (const n of items) {
    const t = Date.parse(n.createdAt);
    const day = Number.isNaN(t) ? '' : istDate(t);
    push(day === today ? 'Today' : day === yesterday ? 'Yesterday' : 'Earlier', n);
  }
  return out;
}

/** Short relative time: "now", "5m", "3h", "2d", then the date. */
export function timeAgo(iso: string, now: number = Date.now()): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const min = Math.max(0, Math.floor((now - t) / 60_000));
  if (min < 1) return 'now';
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d`;
  return new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
}

const LOOK: Record<string, { icon: IconName; tone: Tone }> = {
  leave_decided: { icon: 'leaf-outline', tone: 'ok' },
  on_duty_decided: { icon: 'briefcase-outline', tone: 'ok' },
  approval_waiting: { icon: 'checkmark-done-outline', tone: 'warn' },
  payslip_ready: { icon: 'document-text-outline', tone: 'ok' },
  overtime_decided: { icon: 'stopwatch-outline', tone: 'info' },
  missed_punch: { icon: 'alert-circle-outline', tone: 'warn' },
  clock_in_reminder: { icon: 'time-outline', tone: 'info' },
  clock_out_reminder: { icon: 'log-out-outline', tone: 'info' },
  task_assigned: { icon: 'checkbox-outline', tone: 'grey' },
  task_mentioned: { icon: 'at-outline', tone: 'grey' },
  calendar: { icon: 'calendar-outline', tone: 'info' },
  calendar_reminder: { icon: 'alarm-outline', tone: 'info' },
  announcement: { icon: 'megaphone-outline', tone: 'info' },
};

/** Icon + colour for a notification type; unknown types get a plain bell. */
export function notificationLook(type: string, title = ''): { icon: IconName; tone: Tone } {
  const look = LOOK[type] ?? { icon: 'notifications-outline' as IconName, tone: 'grey' as Tone };
  // A refusal reads as one at a glance.
  if (/not approved|rejected/i.test(title)) return { icon: look.icon, tone: 'bad' };
  return look;
}
