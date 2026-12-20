/**
 * HR notices: the list, one notice, the unread dot, and "seen".
 *
 *   useAnnouncementsUnread()  the dot on the Me tab row (polled with the bell)
 *   useAnnouncementList()     keyset-paged (GET /hr/me/announcements)
 *   useAnnouncement(id)       one notice (a push tap lands here)
 *   useMarkSeen()             opening a notice marks it seen. Not optimistic:
 *                             the dot clears when the server confirms.
 */
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { api, type AnnouncementPage } from '../api';
import { markSeenInPages } from './pages';

export const ANNOUNCE_KEY = ['announcements'] as const;
export const ANNOUNCE_UNREAD_KEY = ['announcements', 'unread'] as const;
export const ANNOUNCE_LIST_KEY = ['announcements', 'list'] as const;
export const announceKey = (id: string) => ['announcements', 'one', id] as const;

type Pages = InfiniteData<AnnouncementPage, string | null>;

export function useAnnouncementsUnread(enabled = true) {
  const q = useQuery({
    queryKey: ANNOUNCE_UNREAD_KEY,
    queryFn: () => api.announcementsUnread(),
    enabled,
    refetchInterval: 5 * 60_000,
    // A server without the route yet (404) just means no dot.
    retry: false,
  });
  return q.data ?? 0;
}

export function useAnnouncementList() {
  const qc = useQueryClient();
  return useInfiniteQuery({
    queryKey: ANNOUNCE_LIST_KEY,
    queryFn: async ({ pageParam }) => {
      const page = await api.announcements(pageParam);
      qc.setQueryData(ANNOUNCE_UNREAD_KEY, page.unread);
      return page;
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
}

export function useAnnouncement(id: string) {
  return useQuery({ queryKey: announceKey(id), queryFn: () => api.announcement(id), enabled: !!id });
}

export function useMarkSeen() {
  const qc = useQueryClient();
  return useMutation({
    meta: { haptic: false },
    mutationFn: (id: string) => api.markAnnouncementSeen(id),
    onSuccess: (unread, id) => {
      qc.setQueryData(ANNOUNCE_UNREAD_KEY, unread);
      const pages = qc.getQueryData<Pages>(ANNOUNCE_LIST_KEY);
      if (pages) qc.setQueryData<Pages>(ANNOUNCE_LIST_KEY, { ...pages, pages: markSeenInPages(pages.pages, id, unread) });
    },
  });
}
