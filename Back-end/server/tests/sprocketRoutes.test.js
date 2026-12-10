/**
 * Sprocket routes (/api/v1/staff/sprocket). The Claude API is a double.
 *
 *   - signed out → 401; a customer → 403; staff and the admin → in
 *   - off → the friendly "Sprocket is off" (never a 500)
 *   - chat streams Server-Sent Events: status, delta, done
 *   - a POST without the CSRF token is refused
 *   - bad input is a 400 before anything is sent to the API
 */
import bcrypt from 'bcryptjs';
import { jest } from '@jest/globals';

jest.setTimeout(120000);

const api = { calls: 0, models: [] };
const stream = (params) => {
  api.calls += 1;
  api.models.push(params?.model);
  const handlers = [];
  return {
    on(event, fn) { if (event === 'text') handlers.push(fn); return this; },
    async finalMessage() {
      handlers.forEach((fn) => fn('Hello from Sprocket'));
      return {
        model: 'claude-opus-5-5', stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 },
        content: [{ type: 'text', text: 'Hello from Sprocket' }],
      };
    },
  };
};
class APIError extends Error {}
class FakeAnthropic { constructor() { this.messages = { stream }; this.beta = { messages: { stream } }; } }
Object.assign(FakeAnthropic, {
  APIError, APIConnectionTimeoutError: class extends APIError {}, AuthenticationError: class extends APIError {},
  PermissionDeniedError: class extends APIError {}, RateLimitError: class extends APIError {},
});
jest.unstable_mockModule('@anthropic-ai/sdk', () => ({ default: FakeAnthropic }));
const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue, getOrderQueue: () => mockQueue, getMediaQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue, variantJobId: (...a) => a.join(':'), enqueueVariantGeneration: () => Promise.resolve(),
  enqueueNotification: () => {}, closeQueues: () => Promise.resolve(),
}));

const request = (await import('supertest')).default;
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const limits = await import('../services/sprocket/limits.js');
const { _resetBriefs } = await import('../services/sprocket/sprocketService.js');

const BASE = '/api/v1/staff/sprocket';
const PW = 'SecurePass123!';
const ENV = { ...process.env };

const csrfFrom = (res) => {
  const x = (res.headers['set-cookie'] || []).find((c) => c.startsWith('XSRF-TOKEN='));
  return x ? x.split(';')[0].split('=')[1] : '';
};
let n = 0;
async function signedIn(role, staff) {
  n += 1;
  const email = `sprocket${n}@autobacs.test`;
  await User.create({ name: 'Nevin T', email, role, staff, phone: '9876543210', passwordHash: await bcrypt.hash(PW, 4) });
  const agent = request.agent(app);
  const res = await agent.post('/api/v1/auth/login').send({ email, password: PW });
  expect(res.status).toBe(200);
  const csrf = csrfFrom(res);
  return {
    get: (url) => agent.get(`${BASE}${url}`),
    post: (url, body = {}, withCsrf = true) => {
      const r = agent.post(`${BASE}${url}`);
      return (withCsrf ? r.set('X-XSRF-TOKEN', csrf) : r).send(body);
    },
    put: (url, body = {}) => agent.put(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf).send(body),
    del: (url) => agent.delete(`${BASE}${url}`).set('X-XSRF-TOKEN', csrf),
  };
}

describe('Sprocket routes', () => {
  beforeAll(async () => { await dbHandler.connect(); });
  afterAll(async () => {
    process.env = ENV;
    await dbHandler.closeDatabase();
    if (cronService?.shutdown) cronService.shutdown();
    if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
  });
  beforeEach(() => {
    process.env.ANTHROPIC_API_KEY = 'sk-test-not-real';
    delete process.env.SPROCKET_ENABLED;
    api.calls = 0;
    api.models.length = 0;
    limits._resetMemoryCounters();
    _resetBriefs();
  });
  afterEach(() => dbHandler.clearDatabase());

  it('signed out → 401; a customer → 403', async () => {
    expect((await request(app).get(`${BASE}/status`)).status).toBe(401);
    const customer = await signedIn('customer');
    expect((await customer.get('/status')).status).toBe(403);
  });

  it('staff and the admin get the status; per-person answers are never cached', async () => {
    const seller = await signedIn('staff', { team: 'sales', active: true, subRole: 'lead' });
    const res = await seller.get('/status');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, enabled: true, usage: { cap: 100 } });
    expect(res.headers['cache-control']).toBe('private, no-store');
    const boss = await signedIn('admin');
    expect((await boss.get('/status')).body.usage.cap).toBe(200);
  });

  it('off → a friendly message, never an error', async () => {
    process.env.SPROCKET_ENABLED = 'false';
    const seller = await signedIn('staff', { team: 'sales', active: true });
    const res = await seller.get('/briefing');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ enabled: false, message: expect.stringMatching(/Sprocket is off/) });
    expect(api.calls).toBe(0);
  });

  it('chat streams status, text and done as Server-Sent Events', async () => {
    const seller = await signedIn('staff', { team: 'sales', active: true });
    const res = await seller.post('/chat/stream', { message: 'Hi Sprocket' }).buffer(true).parse((r, cb) => {
      let data = '';
      r.on('data', (c) => { data += c; });
      r.on('end', () => cb(null, data));
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/event-stream/);
    expect(res.body).toContain('event: status');
    expect(res.body).toContain('event: delta\ndata: {"text":"Hello from Sprocket"}');
    expect(res.body).toContain('event: done');
    const history = await seller.get('/conversation');
    expect(history.body.messages.map((m) => m.text)).toEqual(['Hi Sprocket', 'Hello from Sprocket']);
  });

  it('logs one line per chat turn with counts only, never the question or answer', async () => {
    const seller = await signedIn('staff', { team: 'sales', active: true });
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await seller.post('/chat/stream', { message: 'Secret question 42' }).buffer(true).parse((r, cb) => {
        r.on('data', () => {});
        r.on('end', () => cb(null, ''));
      });
      const lines = log.mock.calls.map((c) => c.join(' ')).filter((l) => l.startsWith('[Sprocket] chat'));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(/^\[Sprocket\] chat done in \d+ms: 1 text parts, 0 tool steps ttft=\d+ms rounds=1$/);
      expect(lines.join(' ')).not.toMatch(/Secret question|Hello from Sprocket/);
    } finally {
      log.mockRestore();
    }
  });

  it('Call mode: streams on the Call-mode model and logs a "call" line with time to first token', async () => {
    const seller = await signedIn('staff', { team: 'sales', active: true });
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const res = await seller.post('/chat/stream', { message: 'cod available?', mode: 'call' }).buffer(true).parse((r, cb) => {
        let data = '';
        r.on('data', (c) => { data += c; });
        r.on('end', () => cb(null, data));
      });
      expect(res.body).toContain('"mode":"call"');
      expect(api.models).toEqual(['claude-haiku-5-5']);
      const lines = log.mock.calls.map((c) => c.join(' ')).filter((l) => l.startsWith('[Sprocket] call'));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(/^\[Sprocket\] call done in \d+ms: 1 text parts, 0 tool steps ttft=\d+ms rounds=1$/);
      expect(lines[0]).not.toMatch(/cod available/);
    } finally {
      log.mockRestore();
    }
    // Same daily cap as any message.
    expect((await seller.get('/status')).body.usage.used).toBe(1);
    expect((await seller.post('/chat/stream', { message: 'hi', mode: 'shout' })).status).toBe(400);
  });

  it('facts sheet: only the admin manages it; a staff member is refused', async () => {
    const seller = await signedIn('staff', { team: 'sales', active: true });
    expect((await seller.get('/facts')).status).toBe(403);
    expect((await seller.post('/facts', { topic: 'cod', question: 'q', answer: 'a', ownerTeam: 'sales' })).status).toBe(403);

    const boss = await signedIn('admin');
    const bad = await boss.post('/facts', { topic: 'nope', question: 'q', answer: 'a', ownerTeam: 'sales' });
    expect(bad.status).toBe(400);
    const made = await boss.post('/facts', {
      topic: 'cod', question: 'Is cash on delivery available?', answer: 'Yes, up to ₹10,000 in Kerala.', ownerTeam: 'operations',
    });
    expect(made.status).toBe(201);
    const { id } = made.body.fact;
    expect(made.body.fact).toMatchObject({ topic: 'cod', ownerTeam: 'operations', active: true });

    const edited = await boss.put(`/facts/${id}`, { answer: 'Yes, up to ₹5,000 anywhere in India.' });
    expect(edited.body.fact.answer).toBe('Yes, up to ₹5,000 anywhere in India.');
    expect((await boss.post(`/facts/${id}/checked`)).status).toBe(200);
    const list = await boss.get('/facts');
    expect(list.body.facts).toHaveLength(1);
    expect(list.body.topics.map((t) => t.value)).toContain('warranty');

    expect((await boss.put('/facts/not-an-id', { answer: 'x' })).status).toBe(400);
    expect((await boss.del(`/facts/${id}`)).status).toBe(200);
    expect((await boss.del(`/facts/${id}`)).status).toBe(404);
  });

  it('refuses a POST without the CSRF token, and bad input before any API call', async () => {
    const seller = await signedIn('staff', { team: 'sales', active: true });
    expect((await seller.post('/chat/stream', { message: 'hi' }, false)).status).toBe(403);
    expect((await seller.post('/chat/stream', { message: '' })).status).toBe(400);
    expect((await seller.post('/chat/stream', { message: 'x'.repeat(2001) })).status).toBe(400);
    expect((await seller.post('/chat/stream', { message: 'hi', conversationId: 'nope' })).status).toBe(400);
    expect((await seller.post('/feedback', { conversationId: 'x', messageId: 'y', feedback: 'up' })).status).toBe(400);
    expect(api.calls).toBe(0);
  });
});
