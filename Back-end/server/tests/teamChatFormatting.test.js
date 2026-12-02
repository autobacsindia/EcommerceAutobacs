/**
 * Team Chat formatting on the server: messages are plain text with markers,
 * never HTML. The server keeps only safe link addresses and the shared colour
 * palette, strips direction-override characters, and sends notifications
 * without markers. Weighted toward what a hostile message could try.
 */
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { app, cronService, adaptiveThrottlingService } from '../app.js';
import * as dbHandler from './db-handler.js';
import User from '../models/User.js';
import ChatMessage from '../models/ChatMessage.js';
import { cleanMessageMarkup, plainMessageText } from '../utils/chatMarkup.js';

const BASE = '/api/v1';
const PASSWORD = 'SecurePass123!';

const csrfFrom = (res) => {
  const xsrf = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='));
  return xsrf ? xsrf.split(';')[0].split('=')[1] : '';
};

async function signIn(email) {
  const agent = request.agent(app);
  const res = await agent.post(`${BASE}/auth/login`).send({ email, password: PASSWORD });
  expect(res.status).toBe(200);
  const csrf = csrfFrom(res);
  return {
    get: (url) => agent.get(`${BASE}${url}`),
    post: (url, body = {}) => agent.post(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    patch: (url, body = {}) => agent.patch(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
  };
}

const createUser = async ({ name, email, role = 'staff', team }) => User.create({
  name, email, role, phone: '9876543210', passwordHash: await bcrypt.hash(PASSWORD, 4),
  ...(team ? { staff: { team, isHead: false, active: true } } : {}),
});

describe('chat markup rules (pure)', () => {
  it('keeps web and mail links; a javascript:/data: link keeps only its words', () => {
    expect(cleanMessageMarkup('[inv](https://x.y/7) [m](mailto:a@b.c)')).toBe('[inv](https://x.y/7) [m](mailto:a@b.c)');
    expect(cleanMessageMarkup('[click](javascript:alert(1))')).toBe('click');
    expect(cleanMessageMarkup('[x](data:text/html,hi) [y](JaVaScRiPt:void)')).toBe('x y');
  });

  it('keeps palette colours; drops the markers of anything else but keeps the words', () => {
    expect(cleanMessageMarkup('{c:red}late{/c} {h:yellow}check{/h}')).toBe('{c:red}late{/c} {h:yellow}check{/h}');
    expect(cleanMessageMarkup('{c:#f00;x:y}hi{/c} {h:red}no{/h}')).toBe('hi no'); // red is a text colour, not a highlight
  });

  it('removes direction-override characters', () => {
    expect(cleanMessageMarkup('invoice‮fdp.exe and ⁦x⁩')).toBe('invoicefdp.exe and x');
  });

  it('leaves ordinary text, maths and "<" alone (it is not HTML)', () => {
    const t = 'a < b, 2*3*4, snake_case, <b>typed</b>';
    expect(cleanMessageMarkup(t)).toBe(t);
  });

  it('plain text for notifications drops every marker', () => {
    expect(plainMessageText('{c:red}*Late*{/c} _pls_ __see__ ~old~ `PR-7` [inv](https://x.y)\n> quoted')).toBe('Late pls see old PR-7 inv\nquoted');
    expect(plainMessageText('rate 2*3*4 order_items_v2')).toBe('rate 2*3*4 order_items_v2');
  });
});

describe('sending and editing formatted messages', () => {
  beforeAll(async () => { await dbHandler.connect(); });
  afterAll(async () => {
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  afterEach(async () => { await dbHandler.clearDatabase(); });

  let sam, anu, company, salesSpace;
  beforeEach(async () => {
    await createUser({ name: 'Owner', email: 'owner@example.com', role: 'admin' });
    await createUser({ name: 'Sam', email: 'sam@example.com', team: 'sales' });
    await createUser({ name: 'Anu', email: 'anu@example.com', team: 'accounts' });
    sam = await signIn('sam@example.com');
    anu = await signIn('anu@example.com');
    const channels = (await sam.get('/chat/channels')).body.channels;
    company = channels.find((c) => c.key === 'company').id;
    salesSpace = channels.find((c) => c.key === 'team:sales').id;
  });

  it('stores the formatting markers as text, cleaned', async () => {
    const res = await sam.post(`/chat/channels/${company}/messages`, {
      text: '*Ship* {c:green}today{/c} [see](javascript:alert(1)) {c:url(x)}bad{/c}‮',
      clientId: 'fmt-test-1',
    });
    expect(res.status).toBe(201);
    expect(res.body.message.text).toBe('*Ship* {c:green}today{/c} see bad');
    const saved = await ChatMessage.findById(res.body.message.id).lean();
    expect(saved.text).toBe('*Ship* {c:green}today{/c} see bad');
  });

  it('old plain-text messages come back unchanged', async () => {
    const res = await sam.post(`/chat/channels/${company}/messages`, { text: 'Order 1234 shipped < 5pm', clientId: 'fmt-test-2' });
    expect(res.body.message.text).toBe('Order 1234 shipped < 5pm');
  });

  it('an edit is cleaned the same way', async () => {
    const sent = await sam.post(`/chat/channels/${company}/messages`, { text: 'draft', clientId: 'fmt-test-3' });
    const res = await sam.patch(`/chat/messages/${sent.body.message.id}`, { text: '[x](javascript:1) {h:pink}ok{/h}' });
    expect(res.status).toBe(200);
    expect(res.body.message.text).toBe('x {h:pink}ok{/h}');
  });

  it('a message made only of an unsafe link is still not empty — its words remain', async () => {
    const res = await sam.post(`/chat/channels/${company}/messages`, { text: '[hello](javascript:1)', clientId: 'fmt-test-4' });
    expect(res.status).toBe(201);
    expect(res.body.message.text).toBe('hello');
  });

  it('permissions are unchanged: someone outside a team space cannot post there', async () => {
    const res = await anu.post(`/chat/channels/${salesSpace}/messages`, { text: '*hi*', clientId: 'fmt-test-5' });
    expect([403, 404]).toContain(res.status);
  });

  it('signed out: refused, never 200', async () => {
    const res = await request(app).get(`${BASE}/chat/channels`);
    expect([401, 403]).toContain(res.status);
  });
});
