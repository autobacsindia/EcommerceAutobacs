/**
 * Where a notification tap may take the app. The server sends
 * `{ type: 'chat', channelId, threadRoot? }` (Back-end chatService.pushForMessage)
 * and `{ type: 'call', callId, … }` when someone calls (chatCallService.startCall);
 * only well-formed ids become a route, so a crafted payload can never deep-link
 * anywhere else. Pure — tests/push.test.ts.
 */
const ID = /^[a-f\d]{24}$/i;

export type PushRoute =
  | { pathname: '/chat/[id]'; params: { id: string; thread?: string; msg?: string; view?: 'updates' } }
  // A call: the Calls tab. If it is still ringing, the call screen opens over it
  // by itself (the app looks for a live call as it comes back to the front).
  | { pathname: '/calls'; params: { call: string } };

export function isCallPush(data: unknown): boolean {
  return (data as { type?: unknown } | null)?.type === 'call';
}

export function pushTarget(data: unknown): PushRoute | null {
  const d = (data ?? {}) as { type?: unknown; channelId?: unknown; threadRoot?: unknown; callId?: unknown; messageId?: unknown; updates?: unknown };
  if (d.type === 'call') {
    return typeof d.callId === 'string' && ID.test(d.callId) ? { pathname: '/calls', params: { call: d.callId } } : null;
  }
  if (d.type !== 'chat' || typeof d.channelId !== 'string' || !ID.test(d.channelId)) return null;
  const thread = typeof d.threadRoot === 'string' && ID.test(d.threadRoot) ? d.threadRoot : undefined;
  // The exact message to show (a thread reply is shown in its thread instead).
  const msg = !thread && typeof d.messageId === 'string' && ID.test(d.messageId) ? d.messageId : undefined;
  // An automatic order update opens the space's Order updates view (it is not in the chat).
  const updates = d.updates === true;
  return { pathname: '/chat/[id]', params: { id: d.channelId, ...(thread ? { thread } : {}), ...(msg ? { msg } : {}), ...(updates ? { view: 'updates' as const } : {}) } };
}

/** The chat a notification belongs to (for clearing a chat's notifications once it is opened). */
export function pushChannel(data: unknown): string | null {
  const d = (data ?? {}) as { type?: unknown; channelId?: unknown };
  return d.type === 'chat' && typeof d.channelId === 'string' && ID.test(d.channelId) ? d.channelId : null;
}

/** Register again when the old token on file is not the one this phone has now. Pure — tests/push.test.ts. */
export function shouldDropOld(old: string | null | undefined, current: string): boolean {
  return !!old && old !== current;
}
