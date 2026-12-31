/** React Query keys, in one place so live updates and screens agree. */
export const keys = {
  me: ['chat-me'] as const,
  people: ['people'] as const,
  channels: ['channels'] as const,
  presence: ['presence'] as const,
  calls: ['calls'] as const,
  timeline: (channelId: string) => ['timeline', channelId] as const,
  thread: (rootId: string) => ['thread', rootId] as const,
  mentions: ['mentions'] as const,
  starred: ['starred'] as const,
  threads: ['threads'] as const,
  pins: (channelId: string) => ['pins', channelId] as const,
  files: (channelId: string) => ['files', channelId] as const,
  members: (channelId: string) => ['members', channelId] as const,
  companyGroups: ['companyGroups'] as const,
  deletedGroups: ['deletedGroups'] as const,
  recentOrders: ['recentOrders'] as const,
  groupSettings: (channelId: string) => ['groupSettings', channelId] as const,
};

export type Timeline = { messages: import('../api/types').Message[]; nextBefore: number | null };

/**
 * What is on screen right now — a chat's messages, its Order updates, or one
 * thread. Only messages of THAT view are read (not counted unread, no banner):
 * a thread being open must not swallow the main chat's new messages.
 * Pure helpers using it: lib/openView.ts.
 */
export type OpenView =
  | { channelId: string; view: 'chat' | 'updates' }
  | { channelId: string; view: 'thread'; threadRoot: string };
let openView: OpenView | null = null;
export const setOpenView = (v: OpenView | null) => {
  openView = v;
};
export const getOpenView = () => openView;
