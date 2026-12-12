/**
 * WhatsApp chat ↔ sales lead, matched by phone number, through the REAL app:
 *   - the chat shows its lead (an open one before a closed one) and who owns it
 *   - the lead shows its WhatsApp chat, for the people who may open the chats page
 */
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { jest } from '@jest/globals';

const { app } = await import('../app.js');
const { default: User } = await import('../models/User.js');
const { default: Lead } = await import('../models/Lead.js');
const { default: SalesRep } = await import('../models/SalesRep.js');
const { default: conversations } = await import('../repositories/whatsappConversationRepository.js');

jest.setTimeout(120000);

const RAVI = '+919876543210';
const PASSWORD = 'SecurePass123!';
let n = 0;
async function login(role, staff) {
  n += 1;
  const email = `lead${n}@autobacs.test`;
  const user = await User.create({
    name: `${role} ${n}`, email, phone: '9000000001', passwordHash: await bcrypt.hash(PASSWORD, 4), role,
    ...(staff && { staff: { active: true, isHead: false, ...staff } }),
  });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  const cookie = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken='));
  return { user, token: cookie ? cookie.split(';')[0].slice('accessToken='.length) : res.body.accessToken };
}
const get = (token, path) => request(app).get(`/api/v1/staff${path}`).set('Authorization', `Bearer ${token}`);

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe('chat → lead', () => {
  it('shows the lead for the number, with its owner', async () => {
    const { user, token } = await login('staff', { team: 'sales' });
    const rep = await SalesRep.create({ name: 'Anu', user: user._id });
    const lead = await Lead.create({ identityKey: 'phone:9876543210', name: 'Ravi', phone: '9876543210', status: 'contacted', assignedRep: rep._id });
    await conversations.recordInbound(RAVI, { waId: 'wamid.1', text: 'hi', name: 'Ravi' });

    const res = await get(token, `/whatsapp-chats/${encodeURIComponent(RAVI)}`);
    expect(res.status).toBe(200);
    expect(res.body.chat.lead).toEqual({
      id: String(lead._id), name: 'Ravi', status: 'contacted', channel: 'website',
      owner: { repId: String(rep._id), name: 'Anu', userId: String(user._id) },
    });
  });

  it('still finds a WhatsApp-only lead (hidden from Website leads), marked as whatsapp', async () => {
    const { token } = await login('staff', { team: 'sales' });
    const lead = await Lead.create({
      identityKey: 'phone:9876543210', name: 'Ravi', phone: '9876543210', status: 'new',
      sources: [{ type: 'whatsapp_chat' }],
    });
    await conversations.recordInbound(RAVI, { waId: 'wamid.1', text: 'hi' });

    const res = await get(token, `/whatsapp-chats/${encodeURIComponent(RAVI)}`);
    expect(res.status).toBe(200);
    expect(res.body.chat.lead).toMatchObject({ id: String(lead._id), channel: 'whatsapp' });
  });

  it('an open lead wins over a newer closed one; no lead → null', async () => {
    const { token } = await login('staff', { team: 'sales' });
    const open = await Lead.create({ identityKey: 'email:ravi@x.test', email: 'ravi@x.test', name: 'Ravi', phone: '9876543210', status: 'new' });
    await Lead.create({ identityKey: 'phone:9876543210', name: 'Ravi old', phone: '9876543210', status: 'lost' });
    await conversations.recordInbound(RAVI, { waId: 'wamid.1', text: 'hi' });
    await conversations.recordInbound('+919811111111', { waId: 'wamid.2', text: 'hi' });

    expect((await get(token, `/whatsapp-chats/${encodeURIComponent(RAVI)}`)).body.chat.lead.id).toBe(String(open._id));
    expect((await get(token, '/whatsapp-chats/%2B919811111111')).body.chat.lead).toBeNull();
  });
});

describe('lead → chat', () => {
  it('the lead page shows the WhatsApp chat for its phone', async () => {
    const { token } = await login('staff', { team: 'sales' });
    const lead = await Lead.create({ identityKey: 'phone:9876543210', name: 'Ravi', phone: '9876543210', status: 'new' });
    const none = await Lead.create({ identityKey: 'phone:9811111112', name: 'Meena', phone: '9811111112', status: 'new' });
    await conversations.recordInbound(RAVI, { waId: 'wamid.1', text: 'Do you have Thar mats?' });

    const res = await get(token, `/leads/${lead._id}`);
    expect(res.status).toBe(200);
    expect(res.body.lead.whatsapp).toMatchObject({ phone: RAVI, preview: { dir: 'in', text: 'Do you have Thar mats?' } });
    expect((await get(token, `/leads/${none._id}`)).body.lead.whatsapp).toBeNull();
  });
});
