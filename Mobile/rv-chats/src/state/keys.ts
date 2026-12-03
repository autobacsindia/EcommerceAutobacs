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
  pins: (channelId: string) => ['pins', channelId] as const,
  files: (channelId: string) => ['files', channelId] as const,
  members: (channelId: string) => ['members', channelId] as const,
};

export type Timeline = { messages: import('../api/types').Message[]; nextBefore: number | null };

/** Which chat is on screen right now (its new messages are read, not counted unread). */
let openChannelId: string | null = null;
export const setOpenChannel = (id: string | null) => {
  openChannelId = id;
};
export const getOpenChannel = () => openChannelId;
