import { isOnScreen, isPushOnScreen } from '../src/lib/openView';
import { msg } from './fixtures';

const CH = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const ROOT = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const OTHER_ROOT = 'cccccccccccccccccccccccc';
const chatPush = (x: Record<string, unknown> = {}) => ({ type: 'chat', channelId: CH, ...x });

describe('what is on screen', () => {
  test('the chat view reads chat messages, not order updates or thread replies', () => {
    const open = { channelId: CH, view: 'chat' as const };
    expect(isOnScreen(open, msg({ channelId: CH }))).toBe(true);
    expect(isOnScreen(open, msg({ channelId: CH, kind: 'system' }))).toBe(false);
    expect(isOnScreen(open, msg({ channelId: CH, threadRoot: ROOT }))).toBe(false);
    expect(isOnScreen(open, msg({ channelId: 'other' }))).toBe(false);
    expect(isOnScreen(null, msg({ channelId: CH }))).toBe(false);
  });

  test('a thread view reads only that thread', () => {
    const open = { channelId: CH, view: 'thread' as const, threadRoot: ROOT };
    expect(isOnScreen(open, msg({ channelId: CH, threadRoot: ROOT }))).toBe(true);
    expect(isOnScreen(open, msg({ channelId: CH, threadRoot: OTHER_ROOT }))).toBe(false);
    expect(isOnScreen(open, msg({ channelId: CH }))).toBe(false);
  });

  test('the Order updates view reads order updates only', () => {
    const open = { channelId: CH, view: 'updates' as const };
    expect(isOnScreen(open, msg({ channelId: CH, kind: 'system' }))).toBe(true);
    expect(isOnScreen(open, msg({ channelId: CH }))).toBe(false);
  });

  // Bug: a thread being open silenced every notification of the whole chat.
  test('notifications: silent only for exactly what is on screen', () => {
    const thread = { channelId: CH, view: 'thread' as const, threadRoot: ROOT };
    expect(isPushOnScreen(thread, chatPush())).toBe(false);
    expect(isPushOnScreen(thread, chatPush({ threadRoot: ROOT }))).toBe(true);
    expect(isPushOnScreen(thread, chatPush({ threadRoot: OTHER_ROOT }))).toBe(false);

    const chat = { channelId: CH, view: 'chat' as const };
    expect(isPushOnScreen(chat, chatPush())).toBe(true);
    expect(isPushOnScreen(chat, chatPush({ threadRoot: ROOT }))).toBe(false);
    expect(isPushOnScreen(chat, chatPush({ updates: true }))).toBe(false);
    expect(isPushOnScreen({ channelId: CH, view: 'updates' }, chatPush({ updates: true }))).toBe(true);

    expect(isPushOnScreen(null, chatPush())).toBe(false);
    expect(isPushOnScreen(chat, { type: 'call', callId: CH })).toBe(false);
  });
});
