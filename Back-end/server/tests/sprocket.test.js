/**
 * Sprocket, the staff AI assistant (services/sprocket/*). The Claude API is a
 * double — no key, no network, no cost. Mongo is real (the in-memory server),
 * and the tools call the REAL panel services, so the permission checks under
 * test are the panel's own.
 *
 * What must hold:
 *   - off (no key, or SPROCKET_ENABLED=false) → a friendly "Sprocket is off", nothing sent
 *   - the lead score is a fixed formula: same input + same time → same score and order
 *   - the 101st message of the day is refused before any API call
 *   - the briefing is generated once per person per day, then served from cache
 *   - tools act as the person: a seller cannot open another seller's order, a
 *     member cannot see someone else's task, a non-head gets no team view,
 *     accounts gets no leads; the admin sees the order
 *   - a tool input that does not fit its schema is never run
 *   - chat streams text, saves the turn with its refs, and feedback is owner-only
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';

jest.setTimeout(120000);

// ── Claude API double ───────────────────────────────────────────────────────
class APIError extends Error { constructor(status, message = 'api error') { super(message); this.status = status; } }
class APIConnectionError extends APIError { constructor() { super(undefined, 'connection'); } }
class APIConnectionTimeoutError extends APIConnectionError {}
class AuthenticationError extends APIError { constructor() { super(401); } }
class PermissionDeniedError extends APIError { constructor() { super(403); } }
class RateLimitError extends APIError { constructor() { super(429); } }

const api = { calls: [], script: [] };
const message = (content, extra = {}) => ({
  model: 'claude-opus-5-5',
  stop_reason: content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn',
  usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 800 },
  content,
  ...extra,
});
const text = (t) => message([{ type: 'text', text: t }]);
const stream = (params, options) => {
  api.calls.push({ params, options });
  const next = api.script.length ? api.script.shift() : text('All good!');
  const handlers = [];
  return {
    on(event, fn) { if (event === 'text') handlers.push(fn); return this; },
    async finalMessage() {
      if (next instanceof Error) throw next;
      for (const b of next.content) if (b.type === 'text') handlers.forEach((fn) => fn(b.text));
      return next;
    },
  };
};
class FakeAnthropic {
  constructor(opts) { this.opts = opts; this.messages = { stream }; this.beta = { messages: { stream } }; }
}
Object.assign(FakeAnthropic, {
  APIError, APIConnectionError, APIConnectionTimeoutError, AuthenticationError, PermissionDeniedError, RateLimitError,
});
jest.unstable_mockModule('@anthropic-ai/sdk', () => ({ default: FakeAnthropic }));

// Task writes push a notification; keep it local.
const pushMock = {
  pushConfigured: () => false, publicKey: () => '', cleanSubscription: (x) => x,
  subscribe: async () => ({}), unsubscribe: async () => ({}), sendToUsers: async () => 0, sendTest: async () => ({}),
};
jest.unstable_mockModule('../services/pushService.js', () => ({ ...pushMock, default: pushMock }));

const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: StaffTask } = await import('../models/StaffTask.js');
const { default: SprocketConversation } = await import('../models/SprocketConversation.js');
const { default: PaymentRequest } = await import('../models/PaymentRequest.js');
const tasks = await import('../services/staffTaskService.js');
const svc = await import('../services/sprocket/sprocketService.js');
const { runTool, RefBook, validateInput, TOOL_DEFS, scrub } = await import('../services/sprocket/tools.js');
const { rankLead, rankLeads } = await import('../services/sprocket/leadRank.js');
const limits = await import('../services/sprocket/limits.js');
const { sprocketConfig, estimateCostUsd } = await import('../config/sprocket.js');
const { _resetClient } = await import('../services/sprocket/claudeLoop.js');

const req = { headers: {}, ip: '127.0.0.1', connection: {}, get: () => '' };
const DUE = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

let n = 0;
const person = (role, staff, name) => {
  n += 1;
  return User.create({
    name, email: `sp${n}@autobacs.test`, phone: '9000000001', passwordHash: 'x', role,
    ...(staff && { staff: { active: true, isHead: false, ...staff } }),
  }).then((u) => u.toObject());
};

/** What the routes hand the services: the user as `protect` loads it. */
const asUser = (u) => User.findById(u._id).lean();

const ENV = { ...process.env };
let admin, sellerA, sellerB, accounts, procHead, procA, marketing;

beforeAll(async () => { await StaffTask.syncIndexes(); });
beforeEach(async () => {
  process.env.ANTHROPIC_API_KEY = 'sk-test-not-real';
  delete process.env.SPROCKET_ENABLED;
  delete process.env.SPROCKET_DAILY_MESSAGES;
  delete process.env.SPROCKET_MONTHLY_BUDGET_USD;
  delete process.env.SPROCKET_MODEL;
  api.calls.length = 0;
  api.script.length = 0;
  limits._resetMemoryCounters();
  svc._resetBriefs();
  _resetClient();
  admin = await person('admin', null, 'Owner Boss');
  sellerA = await person('staff', { team: 'sales', subRole: 'lead' }, 'Nevin Thomas');
  sellerB = await person('staff', { team: 'sales', subRole: 'lead' }, 'Manu Raj');
  accounts = await person('staff', { team: 'accounts' }, 'Asha K');
  procHead = await person('staff', { team: 'procurement', isHead: true }, 'Priya S');
  procA = await person('staff', { team: 'procurement' }, 'Arun P');
  marketing = await person('staff', { team: 'marketing' }, 'Meera V');
});
afterAll(() => { process.env = ENV; });

/** Collects the SSE events chat() emits. */
const collector = () => {
  const events = [];
  const emit = (event, data) => events.push({ event, data });
  return { events, emit, of: (e) => events.filter((x) => x.event === e).map((x) => x.data) };
};

// ── on / off ────────────────────────────────────────────────────────────────

describe('switched off', () => {
  it('with no API key: a friendly "Sprocket is off", nothing sent', async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const s = await svc.status(sellerA);
    expect(s).toEqual({ enabled: false, message: expect.stringMatching(/Sprocket is off/) });
    const b = await svc.briefing(sellerA);
    expect(b.enabled).toBe(false);
    const c = collector();
    await svc.chat(sellerA, { message: 'hi' }, c.emit);
    expect(c.of('error')[0]).toEqual({ message: expect.stringMatching(/Sprocket is off/), off: true });
    expect(api.calls).toHaveLength(0);
  });

  it('with SPROCKET_ENABLED=false: off even though the key is set', async () => {
    process.env.SPROCKET_ENABLED = 'false';
    expect(sprocketConfig()).toMatchObject({ enabled: false, offReason: 'disabled' });
    expect((await svc.status(sellerA)).enabled).toBe(false);
    const c = collector();
    await svc.chat(sellerA, { message: 'hi' }, c.emit);
    expect(c.of('error')[0].off).toBe(true);
    expect(api.calls).toHaveLength(0);
  });

  it('the status never carries the key', async () => {
    const s = await svc.status(sellerA);
    expect(JSON.stringify(s)).not.toContain('sk-test');
    expect(s).toMatchObject({ enabled: true, usage: { used: 0, cap: 100, remaining: 100 } });
  });
});

// ── lead score ──────────────────────────────────────────────────────────────

describe('lead score is a fixed formula', () => {
  const NOW = new Date('2026-12-04T05:00:00Z'); // 10:30 IST
  const fresh = {
    key: 'm:1', kind: 'meta', createdAt: '2026-12-04T03:00:00Z', product: 'Thar seat covers', campaign: 'Dec ads', hasPhone: true,
  };

  it('same lead and same time → same score and reasons, every time', () => {
    const a = rankLead(fresh, NOW);
    const b = rankLead({ ...fresh }, NOW);
    expect(a).toEqual(b);
    expect(a.score).toBe(30 + 20 + 15 + 10 + 5 + 20);
    expect(a.reasons).toEqual(['came in 2 hours ago', 'still new', 'asked about Thar seat covers', 'not called yet']);
  });

  it('closed leads score 0; stale and contacted leads rank below fresh ones', () => {
    expect(rankLead({ ...fresh, followUpStatus: 'not_interested' }, NOW).score).toBe(0);
    expect(rankLead({ kind: 'website', status: 'won', crmScore: 90 }, NOW).score).toBe(0);
    const old = rankLead({ ...fresh, createdAt: '2026-11-10T03:00:00Z' }, NOW).score;
    const called = rankLead({ ...fresh, lastContactAt: '2026-12-04T04:30:00Z', followUpStatus: 'responded' }, NOW).score;
    expect(old).toBeLessThan(rankLead(fresh, NOW).score);
    expect(called).toBeLessThan(rankLead(fresh, NOW).score);
  });

  it('an overdue follow-up and a strong CRM signal count', () => {
    const base = { key: 'w:1', kind: 'website', createdAt: '2026-12-01T03:00:00Z', status: 'contacted', lastContactAt: '2026-12-02T05:00:00Z' };
    const overdue = rankLead({ ...base, nextFollowUpAt: '2026-12-03T05:00:00Z', crmScore: 70 }, NOW);
    expect(overdue.reasons).toEqual(expect.arrayContaining(['follow-up overdue', 'strong buying signal']));
    expect(overdue.score).toBeGreaterThan(rankLead({ ...base, crmScore: 0 }, NOW).score);
  });

  it('the ranking order does not depend on input order', () => {
    const leads = [
      { ...fresh, key: 'm:a' },
      { ...fresh, key: 'm:b', createdAt: '2026-12-02T03:00:00Z' },
      { ...fresh, key: 'm:c', product: '' },
      { ...fresh, key: 'm:d' },
    ];
    const order1 = rankLeads(leads, NOW).map((l) => l.key);
    const order2 = rankLeads([...leads].reverse(), NOW).map((l) => l.key);
    expect(order1).toEqual(order2);
    expect(order1).toEqual(['m:a', 'm:d', 'm:b', 'm:c']);
  });
});

// ── limits ──────────────────────────────────────────────────────────────────

describe('the daily cap', () => {
  it('blocks the 101st message, before any API call', async () => {
    const config = sprocketConfig();
    for (let i = 0; i < 100; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      expect((await limits.takeDailyMessage(sellerA, config)).allowed).toBe(true);
    }
    const c = collector();
    await svc.chat(sellerA, { message: 'one more' }, c.emit);
    expect(c.of('error')[0]).toEqual({ message: expect.stringMatching(/all 100 Sprocket messages/), cap: true });
    expect(api.calls).toHaveLength(0);
    // Someone else's day is untouched.
    expect((await limits.takeDailyMessage(sellerB, config)).allowed).toBe(true);
  });

  it('is per IST day', async () => {
    const config = { ...sprocketConfig(), dailyMessages: 1 };
    const late = new Date('2026-12-04T18:00:00Z'); // 23:30 IST, 4 Dec
    const next = new Date('2026-12-04T19:00:00Z'); // 00:30 IST, 5 Dec
    expect((await limits.takeDailyMessage(sellerA, config, late)).allowed).toBe(true);
    expect((await limits.takeDailyMessage(sellerA, config, late)).allowed).toBe(false);
    expect((await limits.takeDailyMessage(sellerA, config, next)).allowed).toBe(true);
  });

  it('the monthly budget stops Sprocket once spent', async () => {
    process.env.SPROCKET_MONTHLY_BUDGET_USD = '1';
    await limits.recordUsage({ costUsd: 1.2, usage: {} }, sprocketConfig());
    const c = collector();
    await svc.chat(sellerA, { message: 'hi' }, c.emit);
    expect(c.of('error')[0].message).toMatch(/this month's limit/);
    expect(api.calls).toHaveLength(0);
  });

  it('estimates cost from token counts (cache reads are cheap)', () => {
    expect(estimateCostUsd('claude-opus-5-5', { input_tokens: 1_000_000 })).toBeCloseTo(4);
    expect(estimateCostUsd('claude-opus-5-5', { cache_read_input_tokens: 1_000_000 })).toBeCloseTo(0.2);
    expect(estimateCostUsd('some-new-model', { output_tokens: 1_000_000 })).toBeCloseTo(20); // unknown → Opus price
  });
});

// ── briefing ────────────────────────────────────────────────────────────────

describe('the daily briefing', () => {
  it('is generated once per day, then cached; refresh makes a new one', async () => {
    api.script.push(text('Good morning Nevin! 1 task due today.'));
    const first = await svc.briefing(sellerA);
    expect(first).toMatchObject({ enabled: true, cached: false, text: 'Good morning Nevin! 1 task due today.' });
    expect(api.calls).toHaveLength(1);

    const again = await svc.briefing(sellerA);
    expect(again).toMatchObject({ cached: true, text: first.text });
    expect(api.calls).toHaveLength(1);

    api.script.push(text('Fresh one'));
    const refreshed = await svc.briefing(sellerA, { refresh: true });
    expect(refreshed).toMatchObject({ cached: false, text: 'Fresh one' });
    expect(api.calls).toHaveLength(2);
    expect((await svc.briefing(sellerA)).text).toBe('Fresh one');
  });

  it('is per person and per day', async () => {
    await svc.briefing(sellerA);
    await svc.briefing(sellerB);
    expect(api.calls).toHaveLength(2);
    await svc.briefing(sellerA, {}, new Date(Date.now() + 26 * 60 * 60 * 1000));
    expect(api.calls).toHaveLength(3);
  });

  it('two tabs opening at once make one briefing', async () => {
    await Promise.all([svc.briefing(sellerA), svc.briefing(sellerA)]);
    expect(api.calls).toHaveLength(1);
  });

  it('sends the person\'s own day as data, with no tools and no contact details', async () => {
    const lead = await person('staff', { team: 'sales', isHead: true }, 'Gita Head');
    await svc.briefing(lead);
    const { params } = api.calls[0];
    expect(params.tools).toBeUndefined();
    expect(params.system[0].cache_control).toEqual({ type: 'ephemeral' });
    const prompt = params.messages[0].content;
    expect(prompt).toContain('"tasks"');
    expect(prompt).toContain('"teamIssues"'); // a head gets the team view
    expect(prompt).not.toMatch(/9000000001|@autobacs\.test/);
  });

  it('a failed call is not cached and says so kindly', async () => {
    api.script.push(new RateLimitError());
    const b = await svc.briefing(sellerA);
    expect(b.error).toMatch(/busy/);
    api.script.push(text('Now it works'));
    expect((await svc.briefing(sellerA)).text).toBe('Now it works');
  });
});

// ── tools act as the person ─────────────────────────────────────────────────

/** An unpaid sales order sold by `seller` (not in the workflow). */
async function salesOrder(seller) {
  return Order.create({
    user: new mongoose.Types.ObjectId(),
    source: 'offline',
    salesUser: seller._id,
    items: [{ product: new mongoose.Types.ObjectId(), name: 'Seat cover', price: 5000, quantity: 1 }],
    shippingAddress: { fullName: 'Ravi Kumar', phone: '9876543210', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
    subtotal: 5000, totalAmount: 5000, status: 'awaiting_payment', paymentStatus: 'pending',
  });
}
const call = async (user, name, input = {}, now = undefined) => {
  const refs = new RefBook();
  const out = await runTool(name, input, { user: await asUser(user), refs, ...(now ? { now } : {}) });
  return { ...out, data: JSON.parse(out.content), refs: refs.list() };
};

describe('tools respect the person\'s permissions', () => {
  it('find_order: the seller who sold it and the admin see it; another seller, marketing and accounts do not', async () => {
    const order = await salesOrder(sellerA);
    const number = `#${String(order._id).slice(-8).toUpperCase()}`;

    const mine = await call(sellerA, 'find_order', { number });
    expect(mine.data).toMatchObject({ found: true, orderNumber: number, customerFirstName: 'Ravi', city: 'Kochi, Kerala' });
    expect(mine.content).not.toMatch(/9876543210|1 Road|Kumar/); // no phone, address or surname
    expect(mine.refs[0]).toMatchObject({ type: 'order', id: String(order._id) });

    expect((await call(admin, 'find_order', { number })).data.found).toBe(true);
    for (const other of [sellerB, marketing, accounts]) {
      // eslint-disable-next-line no-await-in-loop
      const r = await call(other, 'find_order', { number });
      expect(r.data.found).toBe(false);
      expect(r.content).not.toContain('Ravi');
    }
  });

  it('find_order: also by "AB-" + the last 8 characters, and nothing for junk', async () => {
    const order = await salesOrder(sellerA);
    const r = await call(sellerA, 'find_order', { number: `AB-${String(order._id).slice(-8)}` });
    expect(r.data.found).toBe(true);
    expect((await call(sellerA, 'find_order', { number: 'xyz' })).data.found).toBe(false);
    expect((await call(sellerA, 'find_order', { number: 'ab' })).data.found).toBe(false); // too short to search
  });

  it('my_tasks: my task is mine; a colleague does not see it', async () => {
    await tasks.createTask(procHead, { dueOn: DUE, title: 'Count stock', assigneeId: String(procA._id) }, req);
    const own = await call(procA, 'my_tasks');
    expect(own.data.dueToday.map((t) => t.title)).toEqual(['Count stock']);
    expect(own.data.counts.dueToday).toBe(1);
    expect(own.refs[0]).toMatchObject({ type: 'task' });

    const other = await call(sellerA, 'my_tasks');
    expect(other.data.dueToday).toEqual([]);
    expect(other.content).not.toContain('Count stock');
  });

  it('team_issues: refused for a member, allowed for a head and the admin', async () => {
    const member = await call(procA, 'team_issues');
    expect(member.data.notAllowed).toBe(true);
    const head = await call(procHead, 'team_issues');
    expect(head.data.scope).toBe('Procurement team');
    expect(head.data.notAllowed).toBeUndefined();
    const boss = await call(admin, 'team_issues');
    expect(boss.data.scope).toBe('whole company');
  });

  it('my_leads: accounts has no access to leads; a seller does', async () => {
    const acc = await call(accounts, 'my_leads', { view: 'mine' });
    expect(acc.data.websiteLeads).toBe('not in your access');
    expect(acc.data.metaLeads).toBe('not in your access');
    expect(acc.data.top).toEqual([]);
    const seller = await call(sellerA, 'my_leads', { view: 'unclaimed' });
    expect(seller.data.websiteLeads).not.toBe('not in your access');
  });

  it('my_follow_ups: the admin is never shown as holding hot soup', async () => {
    const r = await call(admin, 'my_follow_ups');
    expect(r.data.hotSoup.note).toMatch(/do not hold hot soup/);
  });
});

// ── orders summary and payment requests ─────────────────────────────────────

const HOUR = 60 * 60 * 1000;
/** A paid order in the team workflow (what the admin overview counts), placed `hoursAgo` back. */
async function paidOrder({ total = 1000, seller = null, status = 'processing', at = null } = {}) {
  const o = await Order.create({
    user: new mongoose.Types.ObjectId(),
    ...(seller ? { salesUser: seller._id, source: 'offline' } : {}),
    items: [{ product: new mongoose.Types.ObjectId(), name: 'Seat cover', price: total, quantity: 1 }],
    shippingAddress: { fullName: 'Ravi Kumar', phone: '9876543210', addressLine1: '1 Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' },
    subtotal: total, totalAmount: total, status, paymentStatus: 'paid', workflow: { enteredAt: new Date(), open: true },
  });
  // createdAt is immutable through Mongoose; move it on the raw collection.
  if (at) await Order.collection.updateOne({ _id: o._id }, { $set: { createdAt: at } });
  return o;
}

let prN = 0;
const payReq = (by, over = {}) => {
  prN += 1;
  return PaymentRequest.create({
    number: `PR-${9000 + prN}`, kind: 'expense', status: 'submitted', team: by.staff?.team || 'operations',
    requestedBy: by._id, requestedByName: by.name, amount: 1000, category: 'fuel',
    payee: { name: 'Fuel Station', method: 'upi', upiId: 'fuel@ok', accountNumber: '123456789012' }, ...over,
  });
};

describe('date ranges (IST)', () => {
  let resolveRange; let MAX_RANGE_DAYS;
  beforeAll(async () => ({ resolveRange, MAX_RANGE_DAYS } = await import('../services/sprocket/tools.js')));

  it('November 2026 by explicit days, last 30 days and this year', () => {
    expect(resolveRange({ from: '2026-11-01', to: '2026-11-30' }, '2026-12-10')).toEqual({ from: '2026-11-01', to: '2026-11-30', days: 30 });
    expect(resolveRange({ period: 'last_month' }, '2026-12-10')).toEqual({ from: '2026-11-01', to: '2026-11-30', days: 30 });
    expect(resolveRange({ period: 'last_30_days' }, '2026-12-10')).toEqual({ from: '2026-11-11', to: '2026-12-10', days: 30 });
    expect(resolveRange({ period: 'this_year' }, '2026-12-10')).toEqual({ from: '2026-01-01', to: '2026-12-10', days: 344 });
    expect(resolveRange({ period: 'last_quarter' }, '2026-12-10')).toMatchObject({ from: '2026-07-01', to: '2026-09-30' });
    expect(resolveRange({ period: 'last_month' }, '2027-01-05')).toMatchObject({ from: '2026-12-01', to: '2026-12-31' });
  });

  it('"today" and "this year" follow India time, not UTC', async () => {
    const { formatIsoDateIST } = await import('../utils/datetime.js');
    // 31 Dec 2026 20:00 UTC is already 1 Jan 2027 in India.
    const today = formatIsoDateIST(new Date('2026-12-31T20:00:00Z'));
    expect(today).toBe('2027-01-01');
    expect(resolveRange({ period: 'this_year' }, today)).toEqual({ from: '2027-01-01', to: '2027-01-01', days: 1 });
  });

  it('caps one question at two years, never runs past today, and rejects bad dates', () => {
    expect(resolveRange({ from: '2024-01-01', to: '2026-12-10' }, '2026-12-10')).toMatchObject({ tooLong: true });
    expect(resolveRange({ from: '2024-12-10', to: '2026-12-10' }, '2026-12-10').days).toBe(MAX_RANGE_DAYS);
    expect(resolveRange({ from: '2026-12-01', to: '2027-03-01' }, '2026-12-10')).toMatchObject({ to: '2026-12-10' });
    expect(resolveRange({ from: '2026-02-30' }, '2026-12-10').error).toMatch(/not a date/);
    expect(resolveRange({ from: '2026-12-09', to: '2026-12-01' }, '2026-12-10').error).toMatch(/after/);
  });
});

describe('orders_summary', () => {
  // Fixed "now" at 15:00 IST so "today" never straddles midnight during the test.
  const now = new Date('2026-12-10T09:30:00Z');

  it('any range: November for Accounts with gross, refunds, net and average, by source and status', async () => {
    await paidOrder({ total: 1000, at: new Date('2026-11-03T06:00:00Z') });
    const sold = await paidOrder({ total: 3000, seller: sellerA, status: 'shipped', at: new Date('2026-11-20T06:00:00Z') });
    await Order.collection.updateOne({ _id: sold._id }, { $set: { cancellations: [{ refund: { status: 'completed', amountPaise: 50000 } }] } });
    await paidOrder({ total: 700, at: new Date('2026-10-31T17:00:00Z') }); // 31 Oct 22:30 IST: October
    await paidOrder({ total: 900, at: new Date('2026-11-30T19:00:00Z') }); // 1 Dec 00:30 IST: December
    const r = (await call(accounts, 'orders_summary', { from: '2026-11-01', to: '2026-11-30' }, now)).data;
    expect(r).toMatchObject({
      orders: 2, grossSalesRupees: 4000, refundsRupees: 500, netSalesRupees: 3500, averageOrderRupees: 2000,
      fromWebsite: { orders: 1, grossRupees: 1000 }, fromSalesTeam: { orders: 1, grossRupees: 3000, refundsRupees: 500, netRupees: 2500 },
    });
    expect(r.byStatus.shipped).toMatchObject({ orders: 1, grossRupees: 3000 });
    expect(r.period).toContain('2026-11-01 to 2026-11-30');
    expect(r.byDay.map((d) => d.date)).toEqual(['2026-11-03', '2026-11-20']);
  });

  it('a payment refund on the order counts when it is larger than the order-side refunds', async () => {
    const o = await paidOrder({ total: 2000, at: new Date('2026-12-09T06:00:00Z') });
    await mongoose.connection.collection('payments').insertOne({ order: o._id, user: o.user, amount: 2000, status: 'refunded', refundAmount: 2000 });
    const r = (await call(admin, 'orders_summary', { period: 'last_7_days' }, now)).data;
    expect(r).toMatchObject({ grossSalesRupees: 2000, refundsRupees: 2000, netSalesRupees: 0 });
  });

  it('long ranges come back by month', async () => {
    await paidOrder({ total: 1000, at: new Date('2026-03-03T06:00:00Z') });
    await paidOrder({ total: 1000, at: new Date('2026-11-03T06:00:00Z') });
    const r = (await call(admin, 'orders_summary', { period: 'this_year' }, now)).data;
    expect(r.orders).toBe(2);
    expect(r.byMonth).toEqual([
      { month: '2026-03', orders: 1, grossRupees: 1000, refundsRupees: 0, netRupees: 1000 },
      { month: '2026-11', orders: 1, grossRupees: 1000, refundsRupees: 0, netRupees: 1000 },
    ]);
  });

  it('a Sales staff member gets counts only — no rupee figure anywhere in the result', async () => {
    await paidOrder({ total: 5432, at: new Date('2026-11-05T06:00:00Z') });
    for (const who of [sellerA, procA, procHead]) {
      // eslint-disable-next-line no-await-in-loop
      const r = await call(who, 'orders_summary', { period: 'last_month' }, now);
      expect(r.data.orders).toBe(1);
      expect(r.data.grossSalesRupees).toBeUndefined();
      expect(r.data.fromWebsite).toEqual({ orders: 1 });
      expect(r.content).not.toContain('5432');
    }
  });

  it('a range over two years is refused plainly, without a query', async () => {
    const r = (await call(accounts, 'orders_summary', { from: '2023-01-01', to: '2026-12-10' }, now)).data;
    expect(r.tooLong).toBe(true);
    expect(r.message).toMatch(/at most 2 years/);
    expect(r.orders).toBeUndefined();
  });

  it('an empty day is zero, not an error', async () => {
    const r = (await call(admin, 'orders_summary', {}, now)).data;
    expect(r).toMatchObject({ orders: 0, grossSalesRupees: 0, netSalesRupees: 0, byStatus: {} });
  });

  it('pipelineNow is there for a member, with no names or money', async () => {
    await paidOrder({ total: 5000 });
    const r = await call(procA, 'orders_summary');
    expect(r.data.pipelineNow).toMatchObject({ openOrders: expect.any(Number), overdue: expect.any(Number), byStage: expect.any(Array) });
    for (const st of r.data.pipelineNow.byStage) expect(Object.keys(st).sort()).toEqual(['orders', 'overdue', 'stage', 'team']);
    expect(r.content).not.toMatch(/5000|Ravi|Kumar|9876543210/);
  });
});

describe('payments_summary', () => {
  const now = new Date('2026-12-10T09:30:00Z');
  const paid = (by, amount, at, over = {}) => payReq(by, { status: 'paid', amount, payment: { method: 'upi', paidAt: at, transactionAt: at }, ...over });

  it('Accounts: paid requests found by PAID date, with rupee total and a split by team, no bank details', async () => {
    // Raised in October, paid in November: counts for November.
    const r1 = await paid(procA, 1200, new Date('2026-11-05T06:00:00Z'));
    await PaymentRequest.collection.updateOne({ _id: r1._id }, { $set: { createdAt: new Date('2026-10-20T06:00:00Z') } });
    await paid(marketing, 800, new Date('2026-11-20T06:00:00Z'));
    await paid(procA, 5000, new Date('2026-12-02T06:00:00Z')); // paid in December: not in
    await payReq(procA, { amount: 999 }); // waiting: not paid
    const r = await call(accounts, 'payments_summary', { status: 'paid', from: '2026-11-01', to: '2026-11-30' }, now);
    expect(r.data).toMatchObject({ scope: 'every team', count: 2, totalRupees: 2000 });
    expect(r.data.period).toContain('2026-11-01 to 2026-11-30');
    expect(r.data.biggest.map((x) => x.amountRupees)).toEqual([1200, 800]);
    expect(r.data.byTeam.map((t) => t.totalRupees)).toEqual([1200, 800]);
    expect(r.content).not.toMatch(/123456789012|fuel@ok/);
  });

  it('anyone else: their own team, counts only, and cannot ask for another team', async () => {
    await paid(procA, 1200, new Date('2026-12-05T06:00:00Z'));
    await paid(marketing, 8765, new Date('2026-12-06T06:00:00Z'));
    const r = await call(marketing, 'payments_summary', { team: 'procurement' }, now);
    expect(r.data).toMatchObject({ count: 1 });
    expect(r.data.totalRupees).toBeUndefined();
    expect(r.data.byTeam).toBeUndefined();
    expect(r.data.scope).toContain('your team');
    expect(r.content).not.toContain('8765');
  });

  it('the two-year cap holds here too', async () => {
    const r = (await call(accounts, 'payments_summary', { from: '2020-01-01', to: '2026-12-10' }, now)).data;
    expect(r.tooLong).toBe(true);
  });

  it('rejects an input outside the schema', () => {
    expect(validateInput('payments_summary', { period: 'forever' })).toBeNull();
    expect(validateInput('payments_summary', { status: 'paid', period: 'last_month' })).toEqual({ status: 'paid', period: 'last_month' });
  });
});

describe('my_approvals', () => {
  it('accounts sees the requests waiting for approval, with count, total and refs to the payment', async () => {
    const a = await payReq(procA, { amount: 1200 });
    await payReq(marketing, { amount: 800 });
    await payReq(procA, { status: 'approved', amount: 5000 }); // approved: the admin's queue, not accounts'
    await payReq(procA, { status: 'paid', amount: 9999 }); // finished

    const r = await call(accounts, 'my_approvals');
    expect(r.data.waitingForYourApproval).toMatchObject({ count: 2, totalRupees: 2000 });
    const rows = r.data.waitingForYourApproval.oldestFirst;
    expect(rows.map((x) => x.number)).toEqual([a.number, expect.any(String)]);
    expect(rows[0]).toMatchObject({ raisedBy: 'Arun', amountRupees: 1200, team: 'Procurement' });
    expect(r.refs[0]).toMatchObject({ type: 'payment', id: String(a._id) });
    // Counts and names only: no bank account, UPI id or surname.
    expect(r.content).not.toMatch(/123456789012|fuel@ok|"P"/);
  });

  it('the admin sees both queues: to approve, and approved waiting to be paid', async () => {
    await payReq(procA, { amount: 1000 });
    await payReq(procA, { status: 'approved', amount: 5000 });
    await payReq(procA, { status: 'on_hold', amount: 300 });
    const r = (await call(admin, 'my_approvals')).data;
    expect(r.scope).toBe('whole company');
    expect(r.waitingForAccountsApproval).toMatchObject({ count: 1, totalRupees: 1000 });
    expect(r.approvedWaitingForYouToPay).toMatchObject({ count: 2, totalRupees: 5300 });
  });

  it('anyone else sees only their own open requests — never the company queue', async () => {
    const mine = await payReq(procA, { amount: 400 });
    await payReq(procHead, { amount: 600 }); // same team, someone else's
    await payReq(marketing, { amount: 700 }); // another team
    const r = await call(procA, 'my_approvals');
    expect(r.data.waitingForYourApproval).toBeUndefined();
    expect(r.data.yourOpenRequests).toMatchObject({ count: 1, totalRupees: 400 });
    expect(r.refs.map((x) => x.id)).toEqual([String(mine._id)]);

    const seller = await call(sellerA, 'my_approvals');
    expect(seller.data.yourOpenRequests).toMatchObject({ count: 0, oldestFirst: [] });
  });

  it('nothing waiting is zero, not an error', async () => {
    const r = (await call(accounts, 'my_approvals')).data;
    expect(r.waitingForYourApproval).toMatchObject({ count: 0, totalRupees: 0, oldestFirst: [] });
  });
});

describe('tool inputs are checked before anything runs', () => {
  it('rejects unknown fields, wrong types, missing required fields and over-long text', () => {
    expect(validateInput('find_order', { number: '#ABC123' })).toEqual({ number: '#ABC123' });
    expect(validateInput('find_order', {})).toBeNull();
    expect(validateInput('find_order', { number: 5 })).toBeNull();
    expect(validateInput('find_order', { number: '#1', extra: 1 })).toBeNull();
    expect(validateInput('my_leads', { view: 'everyone' })).toBeNull();
    expect(validateInput('vehicle_fitment', { make: 'Mahindra', year: 1800 })).toBeNull();
    expect(validateInput('search_products', { query: 'x'.repeat(101) })).toBeNull();
    expect(validateInput('nope', {})).toBeNull();
    expect(validateInput('orders_summary', {})).toEqual({});
    expect(validateInput('orders_summary', { days: 7 })).toEqual({ days: 7 });
    expect(validateInput('orders_summary', { days: 732 })).toBeNull();
    expect(validateInput('orders_summary', { from: '2026-11-01', to: '2026-11-30' })).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(validateInput('orders_summary', { days: '1' })).toBeNull();
    expect(validateInput('my_approvals', { status: 'all' })).toBeNull();
  });

  it('a bad input comes back as an error result; an unknown tool too', async () => {
    const bad = await runTool('find_order', { number: 42 }, { user: sellerA, refs: new RefBook() });
    expect(bad.isError).toBe(true);
    expect(JSON.parse(bad.content)).toHaveProperty('INVALID_JSON');
    const unknown = await runTool('delete_order', {}, { user: sellerA, refs: new RefBook() });
    expect(unknown.isError).toBe(true);
  });

  it('every tool streams its input eagerly and the set is fixed (cached prefix)', () => {
    expect(TOOL_DEFS.every((t) => t.eager_input_streaming === true)).toBe(true);
    expect(TOOL_DEFS.map((t) => t.name)).toEqual([
      'my_tasks', 'my_follow_ups', 'my_leads', 'find_order', 'search_products', 'vehicle_fitment', 'team_issues',
      'orders_summary', 'my_approvals', 'payments_summary', 'team_work', 'my_attendance', 'team_attendance', 'business_facts',
    ]);
  });

  it('scrub removes phone numbers and emails from free text', () => {
    expect(scrub('Call Ravi on +91 98765 43210 or ravi@example.com')).toBe('Call Ravi on [phone] or [email]');
  });
});

// ── chat ────────────────────────────────────────────────────────────────────

describe('a chat turn', () => {
  it('runs a tool as the person, streams text, saves the turn with its refs', async () => {
    await tasks.createTask(procHead, { dueOn: DUE, title: 'Count stock', assigneeId: String(procA._id) }, req);
    api.script.push(message([
      { type: 'text', text: 'Let me check.' },
      { type: 'tool_use', id: 'toolu_1', name: 'my_tasks', input: {} },
    ]));
    api.script.push(text('You have 1 task due today: Count stock [[ref_1]]. You\'ve got this!'));

    const c = collector();
    await svc.chat(await asUser(procA), { message: 'What should I do first?' }, c.emit);

    expect(c.of('tool')).toEqual([{ label: 'Checking your tasks' }]);
    expect(c.of('delta').map((d) => d.text).join('')).toContain('Count stock [[ref_1]]');
    const [done] = c.of('done');
    expect(done.refs[0]).toMatchObject({ key: 'ref_1', type: 'task' });
    expect(done.usage).toMatchObject({ used: 1, cap: 100 });

    // The second round carried the tool result back in ONE user message.
    const second = api.calls[1].params.messages;
    expect(second[second.length - 1].content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 'toolu_1' });
    expect(api.calls[0].params.output_config).toEqual({ effort: 'low' });

    const saved = await SprocketConversation.findById(done.conversationId).lean();
    expect(saved.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(saved.messages[1].refs[0].key).toBe('ref_1');
    expect(saved.expiresAt.getTime()).toBeGreaterThan(Date.now());
    // Only text is kept: no tool result in the stored history.
    expect(JSON.stringify(saved)).not.toContain('tool_result');
  });

  it('continues the same conversation without resending old link markers', async () => {
    api.script.push(text('First answer [[ref_1]]'));
    const c1 = collector();
    await svc.chat(sellerA, { message: 'one' }, c1.emit);
    const { conversationId } = c1.of('done')[0];
    api.script.push(text('Second answer'));
    const c2 = collector();
    await svc.chat(sellerA, { message: 'two', conversationId }, c2.emit);
    expect(c2.of('done')[0].conversationId).toBe(conversationId);
    const sent = api.calls[1].params.messages;
    expect(sent.map((m) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(sent[1].content).toBe('First answer');
  });

  it('someone else\'s conversation id starts a new conversation instead', async () => {
    const c1 = collector();
    await svc.chat(sellerA, { message: 'mine' }, c1.emit);
    const { conversationId } = c1.of('done')[0];
    const c2 = collector();
    await svc.chat(sellerB, { message: 'peek', conversationId }, c2.emit);
    expect(c2.of('done')[0].conversationId).not.toBe(conversationId);
    expect(api.calls[1].params.messages).toHaveLength(1);
  });

  it('feedback is saved on my own answers only', async () => {
    const c = collector();
    await svc.chat(sellerA, { message: 'hi' }, c.emit);
    const { conversationId, messageId } = c.of('done')[0];
    expect(await svc.giveFeedback(sellerB, { conversationId, messageId, feedback: 'down' })).toBe(false);
    expect(await svc.giveFeedback(sellerA, { conversationId, messageId, feedback: 'up' })).toBe(true);
    const latest = await svc.latestConversation(sellerA);
    expect(latest.messages[1].feedback).toBe('up');
    expect((await svc.latestConversation(sellerB)).messages).toEqual([]);
  });

  it('an empty message, a refusal and an API outage are friendly', async () => {
    const empty = collector();
    await svc.chat(sellerA, { message: '   ' }, empty.emit);
    expect(empty.of('error')[0].message).toMatch(/Type a question/);

    api.script.push(message([], { stop_reason: 'refusal' }));
    const refused = collector();
    await svc.chat(sellerA, { message: 'something odd' }, refused.emit);
    expect(refused.of('done')[0].replaceText).toMatch(/cannot help with that/);

    api.script.push(new AuthenticationError());
    const down = collector();
    await svc.chat(sellerA, { message: 'hi' }, down.emit);
    expect(down.of('error')[0].message).toMatch(/Sprocket is off/);
  });

  it('stops after the tool-round limit instead of looping', async () => {
    for (let i = 0; i < 10; i += 1) {
      api.script.push(message([{ type: 'tool_use', id: `toolu_${i}`, name: 'my_tasks', input: {} }]));
    }
    const c = collector();
    await svc.chat(sellerA, { message: 'loop' }, c.emit);
    expect(api.calls.length).toBe(sprocketConfig().maxToolRounds + 1);
    expect(c.of('done')).toHaveLength(1);
  });

  it('the conversation TTL index is scoped with a $type partial filter', () => {
    const ttl = SprocketConversation.schema.indexes().find(([, o]) => o?.expireAfterSeconds !== undefined);
    expect(ttl[0]).toEqual({ expiresAt: 1 });
    expect(ttl[1].partialFilterExpression).toEqual({ expiresAt: { $type: 'date' } });
  });
});

describe('chatSummary (the per-turn log line)', () => {
  it('names how the turn ended', async () => {
    const { chatSummary } = await import('../routes/sprocket.js');
    const sent = (o) => ({ delta: 0, tool: 0, done: 0, error: 0, ...o });
    expect(chatSummary({ sent: sent({ delta: 3, tool: 1, done: 1 }), ms: 3863 })).toBe('[Sprocket] chat done in 3863ms: 3 text parts, 1 tool steps');
    expect(chatSummary({ sent: sent({ error: 1 }), ms: 10 })).toMatch(/chat error in 10ms/);
    expect(chatSummary({ sent: sent({ delta: 2 }), ms: 900, clientGoneMs: 850 })).toBe('[Sprocket] chat client_gone in 900ms: 2 text parts, 0 tool steps client_gone_after=850ms');
    expect(chatSummary({ sent: sent(), ms: 5 })).toMatch(/chat no_end in 5ms/);
  });
});
