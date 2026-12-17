/**
 * Owner 2026-12-17: the AI is OFF and the sales team answers every chat. The panel's
 * "Waiting for a reply" tab (needsHuman) must list every customer who wrote last, and
 * drop them as soon as someone from the team replies (panel or Waplify inbox).
 */
import { jest } from '@jest/globals';

await import('../app.js');
const { default: WhatsAppConversation } = await import('../models/WhatsAppConversation.js');
const { default: conversations } = await import('../repositories/whatsappConversationRepository.js');
const { acceptInbound } = await import('../services/rexa/replyService.js');
const { summary, listChats } = await import('../services/rexa/chatPanelService.js');

jest.setTimeout(60000);

const ENV = { ...process.env };
const RAVI = '+919876543210';
let n = 0;
const inbound = (over = {}) => {
  n += 1;
  return { contact_phone: '919876543210', message_id: `wamid.in${n}`, content: 'Thar mats price?', message_type: 'text', contact_name: 'Ravi', ...over };
};
const chat = () => WhatsAppConversation.findById(RAVI).lean();

beforeEach(async () => {
  process.env.AI_REPLY_MODE = 'off';
  process.env.AI_REPLY_STYLE = 'salesman';
  delete process.env.REDIS_URL;
  delete process.env.QUEUE_REDIS_URL;
  await WhatsAppConversation.deleteMany({});
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { jest.restoreAllMocks(); });
afterAll(() => { process.env = ENV; });

describe('AI off: a customer message waits for the team', () => {
  it('a new message flags the chat, counts in the tab and is listed there', async () => {
    expect(await acceptInbound(inbound())).toBe('new');
    expect((await chat()).needsHuman).toBe(true);
    expect((await summary()).needsHuman).toBe(1);
    const page = await listChats({ filter: 'needs_human' });
    expect(page.chats.map((c) => c.phone)).toEqual([RAVI]);
    expect(page.chats[0].needsHuman).toBe(true);
  });

  it('a panel reply clears it; the next customer message flags it again', async () => {
    await acceptInbound(inbound());
    await conversations.claimStaffSend(RAVI, 'k1', { text: 'Yes, 4,499', staffName: 'Anu', pause: false });
    expect((await chat()).needsHuman).toBe(false);
    expect((await summary()).needsHuman).toBe(0);
    await acceptInbound(inbound({ content: 'Fits 2023?' }));
    expect((await chat()).needsHuman).toBe(true);
  });

  it('a panel reply that FAILED to send puts it back in the tab', async () => {
    await acceptInbound(inbound());
    await conversations.claimStaffSend(RAVI, 'k1', { text: 'Yes', staffName: 'Anu', pause: false });
    await conversations.settleStaffSend(RAVI, 'k1', { state: 'failed', note: 'Not sent: refused' });
    expect((await chat()).needsHuman).toBe(true);
  });

  it('a reply from the Waplify inbox clears it too', async () => {
    await acceptInbound(inbound());
    await conversations.recordInboxSend(RAVI, { waId: 'wamid.out1', staffName: 'Anu', text: '' });
    expect((await chat()).needsHuman).toBe(false);
  });

  it('a webhook retry of an answered message does NOT flag it again', async () => {
    const msg = inbound();
    await acceptInbound(msg);
    await conversations.claimStaffSend(RAVI, 'k1', { text: 'Yes', staffName: 'Anu', pause: false });
    expect(await acceptInbound(msg)).toBe('duplicate');
    expect((await chat()).needsHuman).toBe(false);
  });

  it('a reaction (👍) needs no answer: not flagged', async () => {
    await acceptInbound(inbound({ message_type: 'reaction', content: '👍' }));
    expect((await chat()).needsHuman).toBe(false);
  });
});

describe('AI answering', () => {
  it('salesman live: a customer message is NOT flagged (the AI may answer it)', async () => {
    process.env.AI_REPLY_MODE = 'live';
    process.env.ANTHROPIC_API_KEY = 'sk-test-not-real';
    await acceptInbound(inbound());
    expect((await chat()).needsHuman).toBe(false);
  });

  it('first_reply style live: still flagged (Sprocket only says hello; a person must answer)', async () => {
    process.env.AI_REPLY_MODE = 'live';
    process.env.AI_REPLY_STYLE = 'first_reply';
    process.env.ANTHROPIC_API_KEY = 'sk-test-not-real';
    await acceptInbound(inbound());
    expect((await chat()).needsHuman).toBe(true);
  });
});
