/**
 * Where a notification tap may take the app. The server sends
 * `{ type: 'chat', channelId, threadRoot? }` (Back-end chatService.pushForMessage);
 * only well-formed ids become a route, so a crafted payload can never deep-link
 * anywhere else. Pure — tests/push.test.ts.
 */
const ID = /^[a-f\d]{24}$/i;

export type PushRoute = { pathname: '/chat/[id]'; params: { id: string; thread?: string } };

export function pushTarget(data: unknown): PushRoute | null {
  const d = (data ?? {}) as { type?: unknown; channelId?: unknown; threadRoot?: unknown };
  if (d.type !== 'chat' || typeof d.channelId !== 'string' || !ID.test(d.channelId)) return null;
  const thread = typeof d.threadRoot === 'string' && ID.test(d.threadRoot) ? d.threadRoot : undefined;
  return { pathname: '/chat/[id]', params: { id: d.channelId, ...(thread ? { thread } : {}) } };
}
