/**
 * WhatsApp chats on the phone follow RV web's rules (components/staff/whatsapp/chatTypes.ts):
 * the 24-hour window decides the reply box, Send never fires twice, the send key is
 * kept until the server answered, and the labels match the web's.
 */
import {
  afterSendError, aiTimingLine, bubbleTone, canSend, chatListPath, chatPath, composerFor, defaultReplyLanguage, emptyText, fillTemplate,
  firstReplyLine, groupByDay, mediaKind, mediaNote, mediaPath, messageBody, modeBanner, openableFile, pauseButton, previewText, senderLabel, stateTag,
  templateReady, waitingLabel, type ChatMessage, type ChatReplyState,
} from '../src/lib/whatsapp';

const reply = (p: Partial<ChatReplyState> = {}): ChatReplyState => ({ allowed: true, windowOpen: true, windowClosesAt: null, optedOut: false, ...p });
const m = (p: Partial<ChatMessage>): ChatMessage => ({
  id: 'm', dir: 'in', by: 'customer', text: 'hi', type: 'text', state: 'answered', note: null, tools: [], at: '2026-12-19T10:00:00Z', ...p,
});
const fmt = (iso: string) => `@${iso.slice(11, 16)}`;

describe('the reply box follows the server (24-hour window, STOP, owner)', () => {
  test('which box shows', () => {
    expect(composerFor(undefined)).toBe('none');
    expect(composerFor(reply({ optedOut: true, windowOpen: true }))).toBe('opted_out');
    expect(composerFor(reply({ allowed: false }))).toBe('not_allowed');
    expect(composerFor(reply())).toBe('free');
    expect(composerFor(reply({ windowOpen: false }))).toBe('template');
  });

  test('Send is disabled while sending, for empty text and for unfilled template blanks', () => {
    const t = { name: 'quote', body: 'Hi {{1}}, {{2}}', variables: 2 };
    const base = { composer: 'free' as const, sending: false, text: 'hello', hasPhoto: false, template: null, params: [] };
    expect(canSend(base)).toBe(true);
    expect(canSend({ ...base, sending: true })).toBe(false);
    expect(canSend({ ...base, text: '   ' })).toBe(false);
    expect(canSend({ ...base, text: '', hasPhoto: true })).toBe(true); // a photo needs no caption
    expect(canSend({ ...base, text: 'x'.repeat(1025), hasPhoto: true })).toBe(false);
    expect(canSend({ ...base, composer: 'template', text: 'free text is not allowed here' })).toBe(false);
    expect(canSend({ ...base, composer: 'template', template: t, params: ['Anu', ''] })).toBe(false);
    expect(canSend({ ...base, composer: 'template', template: t, params: ['Anu', 'the rack'] })).toBe(true);
    expect(canSend({ ...base, composer: 'template', template: t, params: ['Anu', 'the rack'], sending: true })).toBe(false);
    for (const composer of ['none', 'opted_out', 'not_allowed'] as const) expect(canSend({ ...base, composer })).toBe(false);
    expect(templateReady(null, [])).toBe(false);
    expect(templateReady({ name: 'n', body: 'no blanks', variables: 0 }, [])).toBe(true);
  });

  test('the send key is kept when the server never answered, renewed once it did', () => {
    expect(afterSendError({ status: 0, message: 'No internet' })).toEqual({ newKey: false, checking: false, note: '' });
    expect(afterSendError(null)).toEqual({ newKey: false, checking: false, note: '' });
    expect(afterSendError({ status: 422, message: '24 hours' })).toEqual({ newKey: true, checking: false, note: '' });
    expect(afterSendError({ status: 502, message: 'Slow', extra: { checking: true } })).toEqual({ newKey: true, checking: true, note: 'Slow' });
    expect(afterSendError({ status: 502, message: '', extra: { checking: true } }).note).toMatch(/Checking whether it went out/);
  });

  test('fillTemplate fills blanks and leaves empty ones visible', () => {
    expect(fillTemplate('Hi {{1}}, your {{2}}', ['Anu', ' '])).toBe('Hi Anu, your {{2}}');
  });

  test('the reply language starts at the customer’s, unless they write English', () => {
    expect(defaultReplyLanguage({ code: 'ml' })).toBe('ml');
    expect(defaultReplyLanguage({ code: 'en' })).toBe('');
    expect(defaultReplyLanguage(null)).toBe('');
  });
});

describe('labels match RV web', () => {
  test('sender, AI and state tags', () => {
    expect(senderLabel(m({}), 'Sprocket')).toBe('Customer');
    expect(senderLabel(m({ dir: 'out', by: 'staff', staffName: 'Divya' }), 'Sprocket')).toBe('Divya');
    expect(senderLabel(m({ dir: 'out', by: 'assistant' }), 'Sprocket')).toBe('AI · Sprocket');
    expect(senderLabel(m({ dir: 'out', by: 'system', staffName: 'Waplify' }), 'Sprocket')).toBe('Waplify');
    expect(stateTag(m({ dir: 'out', state: 'sent' }))).toBe('');
    expect(stateTag(m({ dir: 'out', state: 'shadow' }))).toBe('Draft, not sent');
    expect(stateTag(m({ state: 'answered' }))).toBe('');
    expect(stateTag(m({ state: 'failed' }))).toBe('Not delivered');
    expect(stateTag(m({ type: 'reaction', state: 'skipped' }))).toBe('');
    expect(bubbleTone(m({}))).toBe('in');
    expect(bubbleTone(m({ dir: 'out', state: 'sent' }))).toBe('sent');
    expect(bubbleTone(m({ dir: 'out', state: 'blocked' }))).toBe('bad');
    expect(bubbleTone(m({ dir: 'out', state: 'sending' }))).toBe('draft');
  });

  test('media: photos shown, voice notes / videos / files sent to RV web', () => {
    expect(mediaKind(m({ type: 'image', media: { mime: null } }))).toBe('image');
    expect(mediaKind(m({ type: 'document', media: { mime: 'audio/ogg' } }))).toBe('audio');
    expect(mediaKind(m({ type: 'video', media: { mime: null } }))).toBe('video');
    expect(mediaKind(m({ type: 'document', media: { mime: 'application/pdf' } }))).toBe('file');
    expect(mediaKind(m({ type: 'image' }))).toBeNull();
    expect(mediaNote('audio')).toMatch(/RV web/);
    expect(messageBody(m({ type: 'image', text: '', media: { mime: 'image/jpeg' } }))).toBe('');
    expect(messageBody(m({ type: 'location', text: '' }))).toBe('Shared a location (open the Waplify inbox to see it)');
    expect(messageBody(m({ type: 'opt_out', text: '' }))).toMatch(/^Replied STOP/);
  });

  test('list lines', () => {
    expect(previewText({ preview: { dir: 'out', state: 'sent', text: 'Done', type: 'text' } })).toBe('Sent: Done');
    expect(previewText({ preview: { dir: 'out', state: 'shadow', text: 'Hi', type: 'text' } })).toBe('Draft, not sent: Hi');
    expect(previewText({ preview: { dir: 'in', state: 'answered', text: '', type: 'image' } })).toBe('Photo');
    expect(previewText({ preview: null })).toBe('');
    const handoff = { reason: 'refund', label: 'Refund', summary: '', at: '2026-12-19T10:00:00Z', leadId: null };
    expect(waitingLabel({ needsHuman: false, handoff: null })).toBe('');
    expect(waitingLabel({ needsHuman: true, handoff: null })).toBe('Waiting for a reply');
    expect(waitingLabel({ needsHuman: true, handoff, lastInboundAt: '2026-12-19T09:00:00Z' })).toBe('Needs a person: Refund');
    // The customer wrote after the hand-over: it is just waiting.
    expect(waitingLabel({ needsHuman: true, handoff, lastInboundAt: '2026-12-19T11:00:00Z' })).toBe('Waiting for a reply');
    expect(emptyText('hidden', '')).toBe('No hidden chats.');
    expect(emptyText('all', 'anu')).toBe('No chat matches "anu".');
  });

  test('assistant banners and the pause button', () => {
    expect(modeBanner(undefined)).toBeNull();
    expect(modeBanner({ mode: 'off', style: 'first_reply', assistantName: 'Sprocket', needsHuman: 0 })).toEqual({ text: expect.stringMatching(/^Automatic replies are off/), live: false });
    expect(modeBanner({ mode: 'live', style: 'salesman', assistantName: 'S', needsHuman: 0, salesWaitMinutes: 4, humanActiveMinutes: 20 })!.text)
      .toMatch(/waits 4 minutes.*last 20 minutes.*waits 10 minutes.*after 2 hours/);
    const chat = { paused: false, reply: reply(), firstReply: null };
    expect(pauseButton(chat, 'salesman', true, 'S')).toBeNull(); // AI off: no button
    expect(pauseButton({ ...chat, reply: reply({ allowed: false }) }, 'salesman', false, 'S')).toBeNull();
    expect(pauseButton(chat, 'salesman', false, 'S')).toEqual({ action: 'pause', label: "I'll handle this (pause AI)" });
    expect(pauseButton({ ...chat, paused: true }, 'every_message', false, 'S')).toEqual({ action: 'resume', label: 'Give back to S' });
    expect(pauseButton(chat, 'first_reply', false, 'S')).toBeNull();
    expect(pauseButton({ ...chat, firstReply: { state: 'scheduled', dueAt: null, at: null, note: null } }, 'first_reply', false, 'S'))
      .toEqual({ action: 'pause', label: "Don't send S's welcome reply" });
    expect(firstReplyLine({ state: 'sent', dueAt: null, at: '2026-12-19T10:05:00Z', note: null }, 'S', fmt)).toBe('S sent the welcome reply at @10:05. Everything after that is up to the team.');
    const now = Date.parse('2026-12-19T10:00:00Z');
    expect(aiTimingLine({ replyAt: '2026-12-19T10:02:41Z', why: 'wait', pauseEndsAt: null }, 'S', now, fmt)).toBe('S will reply in 2:41 unless you answer.');
    expect(aiTimingLine({ replyAt: '2026-12-19T09:59:00Z', why: 'wait', pauseEndsAt: null }, 'S', now, fmt)).toMatch(/answering now/);
    expect(aiTimingLine(null, 'S', now, fmt)).toBeNull();
  });
});

describe('bubbles are grouped by India day, sender shown once per run', () => {
  test('days and runs', () => {
    const now = new Date('2026-12-19T12:00:00Z');
    const g = groupByDay([
      m({ id: 'a', at: '2026-12-18T17:00:00Z' }), // 18 Dec 22:30 IST
      m({ id: 'b', at: '2026-12-18T19:00:00Z' }), // 19 Dec 00:30 IST — a new day
      m({ id: 'c', at: '2026-12-19T09:00:00Z' }),
      m({ id: 'd', dir: 'out', by: 'staff', staffName: 'Divya', at: '2026-12-19T09:01:00Z' }),
      m({ id: 'e', dir: 'out', by: 'staff', staffName: 'Anu', at: '2026-12-19T09:02:00Z' }),
    ], now);
    expect(g.map((x) => x.label)).toEqual(['Yesterday', 'Today']);
    expect(g[1].items.map((i) => [i.m.id, i.first])).toEqual([['b', true], ['c', false], ['d', true], ['e', true]]);
    expect(groupByDay([], now)).toEqual([]);
  });
});

test('paths are RV web’s, with the phone encoded', () => {
  expect(chatListPath({ filter: 'all', q: '' })).toBe('/staff/whatsapp-chats');
  expect(chatListPath({ filter: 'needs_human', q: ' anu ', cursor: 'c 1' })).toBe('/staff/whatsapp-chats?filter=needs_human&q=anu&cursor=c+1');
  expect(chatPath('+919800000401')).toBe('/staff/whatsapp-chats/%2B919800000401');
  expect(mediaPath('+91 98', 'm/1')).toBe('/api/v1/staff/whatsapp-chats/%2B91%2098/messages/m%2F1/media');
});

test('only documents open on the phone; an app or an unknown type never does', () => {
  const f = (mime: string | null, type = 'document') => openableFile(m({ id: 'wamid.A/1==', type, media: { mime } }));
  expect(f('application/pdf')).toEqual({ mime: 'application/pdf', name: 'whatsapp-wamidA1.pdf' });
  expect(f('Text/CSV; charset=utf-8')).toEqual({ mime: 'text/csv', name: 'whatsapp-wamidA1.csv' });
  for (const bad of ['application/vnd.android.package-archive', 'text/html', 'application/octet-stream', 'constructor', '', null]) expect(f(bad)).toBeNull();
  expect(f('audio/ogg', 'audio')).toBeNull();
  expect(f('image/png', 'image')).toBeNull();
});
