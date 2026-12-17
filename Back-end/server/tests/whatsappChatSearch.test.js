/**
 * Owner 2026-12-17: staff find a customer's chat from the search box instead of
 * paging "Show more" 30 at a time. Full number → exact lookup; otherwise part of the
 * name or number. Paging still works while searching.
 */
import { jest } from '@jest/globals';

await import('../app.js');
const { default: WhatsAppConversation } = await import('../models/WhatsAppConversation.js');
const { default: conversations } = await import('../repositories/whatsappConversationRepository.js');
const { listChats, searchOf } = await import('../services/rexa/chatPanelService.js');

jest.setTimeout(60000);

const T0 = new Date('2026-12-17T05:00:00Z');
const add = (phone, name, minutesAgo) => conversations.recordInbound(phone, {
  waId: `wamid.${phone}.${minutesAgo}`, text: 'Hi', name, at: new Date(T0.getTime() - minutesAgo * 60000),
});

beforeEach(async () => {
  await WhatsAppConversation.deleteMany({});
  jest.spyOn(console, 'log').mockImplementation(() => {});
  await add('+919876543210', 'Ravi Kumar', 1);
  await add('+919812300000', 'Anu', 2);
  await add('+918000000001', 'ravi s', 3);
  await add('+917000000002', '', 4);
});
afterEach(() => { jest.restoreAllMocks(); });

const phones = (page) => page.chats.map((c) => c.phone);

describe('searchOf', () => {
  it.each([
    ['9876543210', { phone: '+919876543210' }],
    ['+91 98765 43210', { phone: '+919876543210' }],
    ['098765-43210', { phone: '+919876543210' }],
    ['Ravi', { text: 'Ravi' }],
    ['98765', { text: '98765' }],
    ['   ', null],
    [undefined, null],
  ])('%p → %p', (q, want) => { expect(searchOf(q)).toEqual(want); });
});

describe('the chat list search', () => {
  it('a full number finds exactly that chat', async () => {
    expect(phones(await listChats({ q: '98765 43210' }))).toEqual(['+919876543210']);
  });

  it('part of a name, any case, newest first', async () => {
    expect(phones(await listChats({ q: 'RAVI' }))).toEqual(['+919876543210', '+918000000001']);
  });

  it('part of a number', async () => {
    expect(phones(await listChats({ q: '98123' }))).toEqual(['+919812300000']);
  });

  it('regex characters are plain text, not a pattern', async () => {
    expect(phones(await listChats({ q: '.*' }))).toEqual([]);
  });

  it('no match: an empty page, no cursor', async () => {
    const page = await listChats({ q: 'Zubair' });
    expect(page.chats).toEqual([]);
    expect(page.nextCursor).toBeNull();
  });

  it('paging still works while searching (cursor + search together)', async () => {
    const first = await listChats({ q: 'ravi', limit: 1 });
    expect(phones(first)).toEqual(['+919876543210']);
    expect(first.nextCursor).toBeTruthy();
    const second = await listChats({ q: 'ravi', limit: 1, cursor: first.nextCursor });
    expect(phones(second)).toEqual(['+918000000001']);
    expect(second.nextCursor).toBeNull();
  });

  it('search combines with the "Waiting for a reply" tab', async () => {
    await WhatsAppConversation.updateOne({ _id: '+918000000001' }, { $set: { needsHuman: true } });
    expect(phones(await listChats({ q: 'ravi', filter: 'needs_human' }))).toEqual(['+918000000001']);
  });

  it('no search: every chat, as before', async () => {
    expect(phones(await listChats({}))).toHaveLength(4);
  });
});
