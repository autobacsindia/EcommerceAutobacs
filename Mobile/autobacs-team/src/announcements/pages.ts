/**
 * Pure helpers for the Announcements list (tested in tests/announcements.test.ts).
 * The server decides who sees what and in which order; these only keep the
 * cached pages in step after "seen", and format for the screen.
 */
import type { Announcement, AnnouncementPage } from '../api/types';

/** Mark one notice seen in every cached page (after the server confirmed it). */
export function markSeenInPages(pages: AnnouncementPage[], id: string, unread: number): AnnouncementPage[] {
  return pages.map((p) => ({
    ...p,
    unread,
    items: p.items.map((a) => (a.id === id ? { ...a, seen: true } : a)),
  }));
}

/** Flatten pages, dropping a repeat id (a post pinned between two page loads). */
export function flattenPages(pages: AnnouncementPage[]): Announcement[] {
  const ids = new Set<string>();
  const out: Announcement[] = [];
  for (const p of pages) {
    for (const a of p.items) {
      if (ids.has(a.id)) continue;
      ids.add(a.id);
      out.push(a);
    }
  }
  return out;
}

/** "Today, 10:42", "Yesterday", "18 Dec". India time. */
export function postedLabel(iso: string, now: number = Date.now()): string {
  const day = (t: number) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const t = new Date(iso).getTime();
  if (day(t) === day(now)) {
    return `Today, ${new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' })}`;
  }
  if (day(t) === day(now - 86_400_000)) return 'Yesterday';
  return new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
}

export const isPdf = (a: Pick<Announcement, 'attachment'>) => a.attachment?.mimeType === 'application/pdf';
