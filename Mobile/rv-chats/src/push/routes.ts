/**
 * Where a notification tap may take the app. The server sends
 * `{ type: 'chat', channelId, threadRoot? }` (Back-end chatService.pushForMessage)
 * and `{ type: 'call', callId, … }` when someone calls (chatCallService.startCall);
 * only well-formed ids become a route, so a crafted payload can never deep-link
 * anywhere else. Pure — tests/push.test.ts.
 */
const ID = /^[a-f\d]{24}$/i;

export type PushRoute =
  | { pathname: '/chat/[id]'; params: { id: string; thread?: string } }
  // A call: the Calls tab. If it is still ringing, the call screen opens over it
  // by itself (the app looks for a live call as it comes back to the front).
  | { pathname: '/calls'; params: { call: string } };

export function isCallPush(data: unknown): boolean {
  return (data as { type?: unknown } | null)?.type === 'call';
}

export function pushTarget(data: unknown): PushRoute | null {
  const d = (data ?? {}) as { type?: unknown; channelId?: unknown; threadRoot?: unknown; callId?: unknown };
  if (d.type === 'call') {
    return typeof d.callId === 'string' && ID.test(d.callId) ? { pathname: '/calls', params: { call: d.callId } } : null;
  }
  if (d.type !== 'chat' || typeof d.channelId !== 'string' || !ID.test(d.channelId)) return null;
  const thread = typeof d.threadRoot === 'string' && ID.test(d.threadRoot) ? d.threadRoot : undefined;
  return { pathname: '/chat/[id]', params: { id: d.channelId, ...(thread ? { thread } : {}) } };
}
