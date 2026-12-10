/**
 * "There is no edit option for the shared chat" (owner, 2026-12-10).
 *
 * The phone hid Edit on any message with no text — so a photo, file or voice
 * note you shared (or forwarded) could never get a caption. The server allows
 * it; these pin the phone's rule to the server's: your own, live, in its
 * window, not a poll.
 */
import { canEditMessage, editSavable } from '../src/lib/format';
import type { Message } from '../src/api/types';
import { msg, person } from './fixtures';

const me = person('me', 'Sam');
const open = new Date(Date.now() + 10 * 60_000).toISOString();
const photo = { url: 'chat/x.jpg', kind: 'image', name: 'x.jpg', mime: 'image/jpeg', size: 10 } as Message['attachments'][number];
const mine = (x: Partial<Message> = {}) => msg({ sender: me, editableUntil: open, ...x });

describe('who gets Edit', () => {
  it.each([
    ['a text message', mine()],
    ['a thread reply', mine({ threadRoot: 'root1' })],
    ['a forwarded message', mine({ forwarded: { by: 'Anu', at: '2026-12-01T06:00:00.000Z' } })],
    ['a photo with a caption', mine({ text: 'Rear bumper', attachments: [photo] })],
    ['a photo with no caption', mine({ text: '', attachments: [photo] })],
  ])('the author, on %s', (_l, m) => {
    expect(canEditMessage(m, 'me')).toBe(true);
  });

  it.each([
    ['someone else’s message', mine({ sender: person('u2', 'Priya') })],
    ['a message past its window', mine({ editableUntil: new Date(Date.now() - 1000).toISOString() })],
    ['a deleted message', mine({ deleted: true, editableUntil: null })],
    ['a message still sending', mine({ pending: 'sending' })],
    ['a poll', mine({ poll: { question: 'Lunch?' } } as Partial<Message>)],
    ['an automatic update', mine({ kind: 'system', sender: null })],
  ])('nobody, on %s', (_l, m) => {
    expect(canEditMessage(m, 'me')).toBe(false);
  });
});

describe('when Save is allowed', () => {
  it('a text-only message cannot be emptied — that is a delete', () => {
    expect(editSavable('   ', { text: 'hi', attachments: [] })).toBe(false);
  });
  it('a photo can get a caption, and lose it again', () => {
    expect(editSavable('Rear bumper', { text: '', attachments: [photo] })).toBe(true);
    expect(editSavable('', { text: 'Rear bumper', attachments: [photo] })).toBe(true);
  });
  it('no change, nothing to save', () => {
    expect(editSavable(' same ', { text: 'same', attachments: [] })).toBe(false);
  });
});
