/**
 * Demo data for the GTM pages (EXPO_PUBLIC_WS_MOCK=1), in memory. Nothing is sent
 * anywhere. Totals and quotes are fixed demo figures, the way the server's are its own.
 */
import type { ResolutionEntry, Resolved } from './resolve';
import type { ReviewSent } from '../lib/reviewWhatsApp';
import { ApiError } from './http';
import type { GtmApi } from './gtm';
import type { CallRow } from '../lib/calls';
import { recordingPath } from '../lib/recording';
import type { OnCallSetting, PersonActivity, TargetSetting } from '../lib/salesActivity';
import type { RescueRow } from '../lib/followUps';
import { DEFAULT_RULES, type SalesCoupon } from '../lib/salesCoupons';
import { addDays, istDate } from '../lib/dates';
import type { ChatDetail, ChatMessage, ChatRow } from '../lib/whatsapp';
import type { InstagramChat } from '../lib/instagram';
import type { InboxRow, ReviewRow } from '../lib/salesInbox';

const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

const week = () => Array.from({ length: 7 }, (_, i) => {
  const day = addDays(istDate(), i - 6);
  return { day, followUps: [12, 15, 9, 20, 18, 0, 7][i], messages: [8, 10, 6, 14, 11, 0, 4][i], calls: [5, 7, 3, 9, 6, 0, 2][i] };
});

const person = (id: string, name: string, head: boolean, f: number): PersonActivity => ({
  id, name, head,
  totals: { followUps: f, messages: Math.round(f * 0.7), calls: Math.round(f * 0.4) },
  daysAtTarget: Math.min(5, Math.floor(f / 15)), workdays: 6, averagePerWorkday: Math.round((f / 6) * 10) / 10,
  days: week(),
});

const calls: CallRow[] = [
  {
    id: 'c1', phone: '+919800000301', customerName: 'Nikhil R', leadId: 'w1', status: 'missed', durationSec: 0, startedAt: ago(1),
    agent: { id: 'u-me', name: 'You' }, agentPhone: null, usualAgent: { id: 'u-me', name: 'You' },
    callback: { needed: true, owner: { id: 'u-me', name: 'You' }, doneAt: null, doneByName: '', how: null },
    hasRecording: false, canPlay: false, canMarkCalledBack: true,
  },
  {
    id: 'c2', phone: '+919800000302', customerName: '', leadId: null, status: 'missed', durationSec: 0, startedAt: ago(3),
    agent: null, agentPhone: null, usualAgent: null,
    callback: { needed: true, owner: null, doneAt: null, doneByName: '', how: null },
    hasRecording: false, canPlay: false, canMarkCalledBack: true,
  },
  {
    id: 'c3', phone: '+919800000303', customerName: 'Sreeja P', leadId: 'w2', status: 'answered', durationSec: 245, startedAt: ago(5),
    agent: { id: 'u2', name: 'Divya' }, agentPhone: null, usualAgent: null,
    callback: { needed: false, owner: null, doneAt: null, doneByName: '', how: null },
    hasRecording: true, canPlay: true, canMarkCalledBack: false,
  },
  {
    id: 'c4', phone: '+919800000304', customerName: 'Arun K', leadId: null, status: 'answered', durationSec: 90, startedAt: ago(7),
    agent: { id: 'u2', name: 'Divya' }, agentPhone: null, usualAgent: null,
    callback: { needed: false, owner: null, doneAt: null, doneByName: '', how: null },
    hasRecording: true, canPlay: true, canMarkCalledBack: false, // the demo server refuses this one
  },
];

const rescue: RescueRow[] = [
  {
    leadId: 'r1', name: 'Arjun Nair', phoneEnd: '4410', phone: '+919800004410', amount: 24850, attempts: 2, reason: 'Payment failed', lastAt: ago(20),
    items: [{ name: 'Bushranger roof rack', variant: 'Large', quantity: 1 }, { name: 'LED light bar', variant: null, quantity: 2 }],
    followingUp: { name: 'You', mine: true }, rescue: null, canSend: true, blocked: null,
  },
  {
    leadId: 'r2', name: 'Liya Thomas', phoneEnd: '8820', phone: null, amount: 6400, attempts: 1, reason: 'Payment expired', lastAt: ago(52),
    items: [{ name: 'Seat cover set', variant: 'Black', quantity: 1 }],
    followingUp: { name: 'Divya', mine: false },
    rescue: { state: 'ready', at: ago(30), byName: 'Divya', total: 6400, sends: 1, nextAt: ago(-48), message: { status: 'delivered', words: 'Delivered', error: null, at: ago(30) } },
    canSend: false, blocked: 'Divya sent a link less than 3 days ago.',
  },
];

let coupons: SalesCoupon[] = [
  {
    id: 'sc1', code: 'GIFT-ANU-7Q2K', name: 'Rahul’s Diwali Gift', customer: { name: 'Rahul', phone: '9847012345' }, type: 'fixed', value: 2000, minOrder: 25000,
    maxDiscount: null, expiresAt: ago(-1), createdAt: ago(0.5), status: 'unused', order: null, shares: [], products: [],
  },
  {
    id: 'sc2', code: 'GTM-ANU-3MZ8', name: '', customer: null, type: 'percentage', value: 5, minOrder: 0, maxDiscount: 2500, expiresAt: null, createdAt: ago(120), status: 'used',
    order: { id: 'o1', number: 'AB-10422', total: 18400, paymentStatus: 'paid' }, shares: [{ channel: 'whatsapp', at: ago(119) }],
    products: [{ id: 'p2', name: 'LED light bar', slug: 'led-light-bar' }],
  },
];

// ── WhatsApp chats (demo: a "sent" reply only lands in this list) ──
const msg = (id: string, dir: 'in' | 'out', text: string, h: number, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id, dir, by: dir === 'in' ? 'customer' : 'staff', text, type: 'text', state: dir === 'in' ? 'answered' : 'sent', note: null, tools: [], at: ago(h), ...extra,
});
const chats: ChatDetail[] = [
  {
    phone: '+919800000401', name: 'Nikhil R', owner: { id: 'u-me', name: 'You' }, paused: false, needsHuman: true, handoff: null,
    lastMessageAt: ago(0.2), lastInboundAt: ago(0.2), canMove: true, canHide: true, hidden: null,
    lead: { id: 'w1', name: 'Nikhil R', status: 'follow_up', channel: 'whatsapp', owner: { repId: 'r1', name: 'You', userId: 'u-me' } },
    reply: { allowed: true, windowOpen: true, windowClosesAt: ago(-23.8), optedOut: false },
    firstReply: null, ai: null, customerLanguage: { code: 'ml', name: 'Malayalam' },
    messages: [
      msg('m1', 'in', 'Hi, is the Bushranger roof rack available for Thar?', 26),
      msg('m2', 'out', 'Yes, it fits the Thar 2020+. Shall I send the price?', 25.5, { staffName: 'You' }),
      msg('m3', 'in', '', 1, { type: 'image', media: { mime: 'image/jpeg' } }),
      msg('m4', 'in', 'ഇത് എന്റെ കാറാണ്. ഡെലിവറി എപ്പോൾ?', 0.2),
    ],
  },
  {
    phone: '+919800000402', name: 'Liya Thomas', owner: { id: 'u2', name: 'Divya' }, paused: false, needsHuman: false, handoff: null,
    lastMessageAt: ago(30), lastInboundAt: ago(30), canMove: true, canHide: true, hidden: null, lead: null,
    reply: { allowed: true, windowOpen: false, windowClosesAt: null, optedOut: false },
    firstReply: null, ai: null, customerLanguage: null,
    messages: [msg('n1', 'in', 'Need seat covers for Creta', 30), msg('n2', 'in', '', 29.9, { type: 'audio', media: { mime: 'audio/ogg' } }), msg('n3', 'in', '', 29.8, { type: 'document', media: { mime: 'application/pdf' } })],
  },
];
const rowOf = (c: ChatDetail): ChatRow => {
  const last = c.messages[c.messages.length - 1];
  return {
    phone: c.phone, name: c.name, owner: c.owner, paused: c.paused, needsHuman: c.needsHuman, handoff: c.handoff,
    lastMessageAt: c.lastMessageAt, lastInboundAt: c.lastInboundAt ?? undefined, hidden: !!c.hidden,
    preview: last ? { dir: last.dir, state: last.state, text: last.text, type: last.type } : null,
  };
};
const findChat = (phone: string) => {
  const c = chats.find((x) => x.phone === phone);
  if (!c) throw new ApiError('Chat not found', 404);
  return c;
};
export function mockSetChatResolved(kind: 'whatsapp' | 'instagram', id: string, resolved: Resolved | null) {
  const entry: ResolutionEntry = { type: resolved ? 'resolve' : 'reopen', at: new Date().toISOString(), by: 'Demo Staff', label: resolved?.label ?? null, note: resolved?.note ?? '' };
  const patch = { resolved, hidden: resolved ? { at: entry.at, byName: 'Demo Staff' } : null };
  if (kind === 'instagram') dm = { ...dm, ...patch, resolutionLog: [entry, ...(dm.resolutionLog ?? [])] };
  else { const c = findChat(id); Object.assign(c, patch, { resolutionLog: [entry, ...(c.resolutionLog ?? [])] }); }
}
const sentKeys = new Set<string>();
const inboxRows: InboxRow[] = [
  { key: 'whatsapp:+919800000401', kind: 'whatsapp', id: '+919800000401', name: 'Nikhil R', phone: '+919800000401', preview: 'ഇത് എന്റെ കാറാണ്…', at: ago(0.2), status: 'needs_reply', owner: { name: 'You', mine: true }, waiting: true, followUp: null, also: ['website'] },
  { key: 'ig:ig1', kind: 'instagram', id: 'ig1', name: 'Meera S', phone: null, preview: 'Price for Thar bumper?', at: ago(0.5), status: 'needs_reply', owner: null, waiting: true, followUp: null },
  { key: 'meta:ml1', kind: 'meta', id: 'ml1', name: 'Arun K', phone: '+919800000403', preview: 'Thar · roof rack', at: ago(2), status: 'new', owner: null, waiting: true, followUp: null },
  { key: 'call:c1', kind: 'call', id: 'c1', name: 'Nikhil R', phone: '+919800000301', preview: 'Missed call', at: ago(1), status: 'call_back', owner: { name: 'You', mine: true }, waiting: true, followUp: null },
  { key: 'website:w2', kind: 'website', id: 'w2', name: 'Sreeja P', phone: '+919800000303', preview: 'Abandoned cart · ₹6,400', at: ago(28), status: 'follow_up', owner: { name: 'Divya', mine: false }, waiting: false, followUp: 'Asked to call tomorrow', overdue: true },
];
const reviews: ReviewRow[] = [
  { key: 'review:o1', kind: 'review', id: 'o1', orderRef: 'AB-10422', name: 'Joseph M', phone: '9800000404', deliveredAt: ago(72), at: ago(72), lastAsk: null },
];

let dm: InstagramChat = {
  id: 'ig1', name: 'Meera S', username: 'meera.demo', profileUrl: 'https://www.instagram.com/', paused: false, needsHuman: true,
  handoff: { reason: 'price', label: 'Asked for a price', summary: 'Wants a bumper for a Thar.', at: ago(0.5), leadId: null },
  lastMessageAt: ago(0.5), owner: null, lead: null, ai: null, canMove: true, canHide: true, hidden: null,
  reply: { allowed: true, windowOpen: true, windowClosesAt: ago(-23) },
  messages: [
    { id: 'd1', dir: 'in', by: 'customer', text: 'Price for Thar bumper?', type: 'text', state: 'answered', note: null, tools: [], at: ago(0.5) },
    { id: 'd2', dir: 'in', by: 'customer', text: '', type: 'image', state: 'skipped', note: null, tools: [], at: ago(0.5) },
  ],
};

let target: TargetSetting = { dailyFollowUps: 15, dailyNewLeads: 5, monthlyTeamSales: 4000000, updatedAt: ago(200), updatedByName: 'Admin' };

let onCall: OnCallSetting = { userId: null, name: '', updatedAt: null, updatedByName: '', choices: [{ id: 'u2', name: 'Divya' }, { id: 'u3', name: 'Rahul' }] };
const reviewSent = new Map<string, ReviewSent>();

export function createMockGtmApi(): GtmApi {
  return {
    async myDay() {
      await wait();
      return {
        day: istDate(), followUps: 9, messages: 6, calls: 4, target: target.dailyFollowUps, left: Math.max(0, target.dailyFollowUps - 9),
        taken: 3, takenTarget: target.dailyNewLeads, takenLeft: Math.max(0, target.dailyNewLeads - 3), overdue: 2,
        streak: 3, streakCapped: false, badges: [{ key: 'early', label: 'Early bird', hint: 'First follow-up before 10 am' }], week: week(),
      };
    },
    async noteCallTap() { await wait(50); },
    async teamActivity(from, to) {
      await wait();
      return { from, to, target: target.dailyFollowUps, people: [person('u1', 'Anoop', true, 88), person('u2', 'Divya', false, 64), person('u3', 'Rahul', false, 41)] };
    },
    async salesMonth() {
      await wait();
      return {
        month: istDate().slice(0, 7), daysLeft: 4, countdown: true, target: target.monthlyTeamSales ?? 4000000, done: 874524, left: 3125476, reached: false,
        me: { sales: 3, value: 146349 }, noSale: { days: 3, lastSaleAt: new Date(Date.now() - 5 * 86_400_000).toISOString() },
      };
    },
    async target() { await wait(); return target; },
    async setTarget(field, value) {
      await wait();
      target = { ...target, [field]: value, updatedAt: new Date().toISOString(), updatedByName: 'You' };
      return target;
    },
    async onCall() { await wait(); return onCall; },
    async setOnCall(userId) {
      await wait();
      const who = onCall.choices.find((c) => c.id === userId);
      if (userId && !who) throw new ApiError('Pick someone in the GTM team.', 400);
      onCall = { ...onCall, userId: who?.id ?? null, name: who?.name ?? '', updatedAt: new Date().toISOString(), updatedByName: 'You' };
      return onCall;
    },
    async metrics(days) {
      await wait();
      return {
        days,
        definitions: { replyTime: 'Office minutes from a customer message to our first reply.', closing: 'Customers responded to who paid for an order.' },
        people: [
          { userId: 'u1', name: 'Anoop', replyTime: { replies: 120, avgOfficeMinutes: 18 }, closing: { responded: 60, chats: 40, leads: 12, metaLeads: 8, closed: 9, ratePercent: 15 } },
          { userId: 'u2', name: 'Divya', replyTime: { replies: 84, avgOfficeMinutes: 72 }, closing: { responded: 41, chats: 30, leads: 6, metaLeads: 5, closed: 4, ratePercent: 9.8 } },
        ],
      };
    },

    async callSummary() { await wait(); return { toCallBack: 2, missedToday: 2, answeredToday: 1, seesAll: true }; },
    async callPeople() { await wait(); return [{ userId: 'u1', name: 'Anoop', head: true }, { userId: 'u2', name: 'Divya', head: false }]; },
    async liveCalls() { await wait(); return []; },
    async availability() {
      await wait();
      const me = { userId: 'u1', name: 'Anoop', head: true, me: true, status: 'available' as const, why: '' as const, until: null, setByName: '' };
      return { people: [me], mine: me, canSetOthers: true };
    },
    async setAvailability() { await wait(); },
    async calls(opts) {
      await wait();
      let rows = opts.view === 'callback' ? calls.filter((c) => c.callback.needed) : calls;
      if (opts.view === 'calls' && opts.status) rows = rows.filter((c) => c.status === opts.status);
      if (opts.agent) rows = rows.filter((c) => c.agent?.id === opts.agent);
      return { calls: rows, nextCursor: null, seesAll: true };
    },
    async calledBack(id) {
      await wait();
      const c = calls.find((x) => x.id === id);
      if (!c) throw new ApiError('Call not found.', 404);
      c.callback = { ...c.callback, needed: false, doneAt: new Date().toISOString(), doneByName: 'You', how: 'button' };
      c.canMarkCalledBack = false;
      return c;
    },

    async rescueList() { await wait(); return { rows: rescue, nextCursor: null, templateReady: true, canSend: true, lookbackDays: 30, gapDays: 3 }; },
    async rescueQuote(leadId) {
      await wait();
      if (leadId !== 'r1') throw new ApiError('Someone already sent a link.', 409);
      return {
        total: 25350, previousTotal: 24850, changed: true, note: 'Prices from the catalogue now. Delivery is added at checkout.',
        lines: [{ name: 'Bushranger roof rack', variant: 'Large', quantity: 1, price: 19950 }, { name: 'LED light bar', variant: null, quantity: 2, price: 2700 }],
      };
    },
    async rescueSend(leadId, expectedTotal) {
      await wait(500);
      const r = rescue.find((x) => x.leadId === leadId);
      if (!r) throw new ApiError('Not found.', 404);
      r.rescue = { state: 'ready', at: new Date().toISOString(), byName: 'You', total: expectedTotal, sends: 1, nextAt: null, message: { status: 'sent', words: 'Sent', error: null, at: new Date().toISOString() } };
      r.canSend = false;
      r.blocked = 'You just sent a link.';
      return { outcome: 'sent', message: 'Sent on WhatsApp (demo).', total: expectedTotal };
    },

    async coupons() { await wait(); return { coupons, nextCursor: null, rules: DEFAULT_RULES, sellerName: 'Anu' }; },
    async makeCoupon(body) {
      await wait(400);
      const c: SalesCoupon = {
        id: `sc${coupons.length + 1}`, code: `GIFT-DEMO-${coupons.length + 1}X`, name: body.name, customer: { name: body.customerName, phone: body.customerPhone },
        type: body.type, value: body.value, minOrder: body.minOrder, maxDiscount: body.type === 'percentage' ? DEFAULT_RULES.maxDiscountRupees : null,
        expiresAt: ago(-body.expiresInMinutes / 60), createdAt: new Date().toISOString(), status: 'unused', order: null, shares: [], products: [],
      };
      coupons = [c, ...coupons];
      return c;
    },
    async shareCoupon(id, channel) {
      await wait();
      coupons = coupons.map((c) => (c.id === id ? { ...c, shares: [...c.shares, { channel, at: new Date().toISOString() }] } : c));
    },

    async chatSummary() { await wait(); return { mode: 'off', style: 'first_reply', assistantName: 'Sprocket', needsHuman: chats.filter((c) => c.needsHuman).length }; },
    async chats(o) {
      await wait();
      let rows = chats.filter((c) => (o.filter === 'resolved' ? !!c.resolved : o.filter === 'hidden' ? !!c.hidden && !c.resolved : !c.hidden));
      if (o.filter === 'mine') rows = rows.filter((c) => c.owner?.id === 'u-me');
      if (o.filter === 'needs_human') rows = rows.filter((c) => c.needsHuman);
      const q = o.q.trim().toLowerCase();
      if (q) rows = rows.filter((c) => c.name.toLowerCase().includes(q) || c.phone.includes(q));
      return { chats: rows.map(rowOf), nextCursor: null };
    },
    async chat(phone) { await wait(); return { ...findChat(phone), canResolve: true }; },
    async chatPeople() { await wait(); return [{ userId: 'u-me', name: 'You', head: true }, { userId: 'u2', name: 'Divya', head: false }]; },
    async pauseChat(phone, action) { await wait(); const c = findChat(phone); c.paused = action === 'pause'; return { ...c }; },
    async hideChat(phone, action) {
      await wait();
      const c = findChat(phone);
      c.hidden = action === 'hide' ? { at: new Date().toISOString(), byName: 'You' } : null;
      return { ...c };
    },
    async moveChat(phone, userId) {
      await wait();
      const c = findChat(phone);
      c.owner = userId === 'u2' ? { id: 'u2', name: 'Divya' } : { id: 'u-me', name: 'You' };
      return { ...c };
    },
    async templates() {
      await wait();
      return {
        templates: [{ name: 'follow_up_quote', body: 'Hi {{1}}, here is the price for {{2}} you asked about. Reply here to order.', variables: 2 }],
        unavailable: [{ name: 'diwali_offer', why: 'It is a marketing template; only utility templates can be sent from here.' }],
        fetchedAt: ago(0.5), reason: null,
      };
    },
    async sendReply(phone, body, clientKey) {
      await wait(600);
      const c = findChat(phone);
      if (sentKeys.has(clientKey)) return { outcome: 'duplicate', chat: { ...c } };
      if ('text' in body && !c.reply?.windowOpen) throw new ApiError('It has been more than 24 hours since this customer last wrote, so WhatsApp only allows an approved template now.', 422);
      sentKeys.add(clientKey);
      const text = 'text' in body ? body.text : `[template ${body.template}] ${body.params.join(' · ')}`;
      c.messages = [...c.messages, msg(`s${Date.now()}`, 'out', text, 0, { staffName: 'You', template: 'template' in body ? body.template : null })];
      c.needsHuman = false;
      return { outcome: 'sent', chat: { ...c } };
    },
    async sendPhoto(phone, _photo, caption, clientKey) {
      await wait(800);
      const c = findChat(phone);
      if (sentKeys.has(clientKey)) return { outcome: 'duplicate', chat: { ...c } };
      sentKeys.add(clientKey);
      c.messages = [...c.messages, msg(`p${Date.now()}`, 'out', caption, 0, { staffName: 'You', type: 'image', media: { mime: 'image/jpeg' } })];
      return { outcome: 'sent', chat: { ...c } };
    },
    async translateMessage(phone, messageId) {
      await wait();
      const m = findChat(phone).messages.find((x) => x.id === messageId);
      if (!m) throw new ApiError('Message not found', 404);
      if (/^[\x00-\x7F]*$/.test(m.text)) return { alreadyEnglish: true };
      m.translation = { text: 'This is my car. When is the delivery?', lang: 'ml', language: 'Malayalam' };
      return { translation: m.translation };
    },
    async translateReply(_phone, text, language) { await wait(); return { text: `(${language}) ${text}`, language: language === 'ml' ? 'Malayalam' : language }; },
    async mediaSource() { return { uri: 'https://picsum.photos/seed/rvws-chat/600/400', headers: {} }; },
    // A demo server (EXPO_PUBLIC_WS_MOCK_AUDIO_URL) plays a made-up sound; never a real recording.
    async recordingSource(id) {
      const base = (process.env.EXPO_PUBLIC_WS_MOCK_AUDIO_URL ?? '').replace(/\/$/, '');
      if (!base) throw new ApiError('No demo recording here.', 404);
      return { uri: `${base}${recordingPath(id)}`, headers: { Authorization: 'Bearer demo-token' } };
    },

    async dmSummary() { await wait(); return { mode: 'live', assistantName: 'Sprocket', salesWaitMinutes: 5, pauseResumeHours: 12 }; },
    async dmPeople() { await wait(); return [{ userId: 'u-me', name: 'You', head: true }, { userId: 'u2', name: 'Divya', head: false }]; },
    async dm() { await wait(); return { ...dm, canResolve: true }; },
    async dmAction(_id, action) {
      await wait();
      dm = action === 'hide' || action === 'unhide'
        ? { ...dm, hidden: action === 'hide' ? { at: new Date().toISOString(), byName: 'You' } : null }
        : { ...dm, paused: action === 'pause' };
      return dm;
    },
    async moveDm(_id, userId) { await wait(); dm = { ...dm, owner: { id: userId, name: userId === 'u2' ? 'Divya' : 'You' } }; return dm; },
    async sendDm(_id, text, clientKey) {
      await wait();
      if (sentKeys.has(clientKey)) return { outcome: 'duplicate', chat: dm };
      sentKeys.add(clientKey);
      const at = new Date().toISOString();
      dm = { ...dm, needsHuman: false, messages: [...dm.messages, { id: clientKey, dir: 'out', by: 'staff', staffName: 'You', text, type: 'text', state: 'sent', note: null, tools: [], at }] };
      return { outcome: 'sent', chat: dm };
    },

    async inboxCounts() { await wait(); return { tabs: { all: 4, whatsapp: 1, instagram: 1, meta: 1, calls: 1, website: 0, reviews: reviews.length }, cap: 100, newDays: 7, overdue: { website: 1 } }; },
    async inbox(o) {
      await wait();
      const kinds: Record<string, string[]> = { whatsapp: ['whatsapp'], instagram: ['instagram'], meta: ['meta'], calls: ['call'], website: ['website'], partners: ['partner'] };
      const closed = (r: InboxRow) => (r.kind === 'instagram' ? !!dm.resolved : !!chats.find((c) => c.phone === r.id)?.resolved);
      let rows = o.tab === 'resolved' ? inboxRows.filter(closed).map((r) => ({ ...r, status: 'lost' as const, waiting: false }))
        : o.tab === 'all' ? inboxRows.filter((r) => !closed(r)) : inboxRows.filter((r) => kinds[o.tab]?.includes(r.kind));
      if (o.view === 'mine') rows = rows.filter((r) => r.owner?.mine);
      const q = o.q.trim().toLowerCase();
      if (q) rows = rows.filter((r) => r.name.toLowerCase().includes(q) || (r.phone ?? '').includes(q));
      return { rows, nextCursor: null, tab: o.tab, view: o.view, sources: [], searchSkipsCalls: !!q };
    },
    async reviews() { await wait(); return { rows: reviews, nextCursor: null, maxAsks: 2 }; },
    async reviewAsked(orderId, via) {
      await wait();
      const r = reviews.find((x) => x.id === orderId);
      if (!r) throw new ApiError('Not found', 404);
      r.lastAsk = { byName: 'You', at: new Date().toISOString(), via, count: (r.lastAsk?.count ?? 0) + 1 };
      return { lastAsk: r.lastAsk, counted: true };
    },
    async reviewStats() { await wait(); return { days: 30, delivered: 40, asked: 22, capped: false, googleLinkSet: false }; },
    async reviewWhatsApp(orderId) { await wait(); return { delivered: true, sent: reviewSent.get(orderId) ?? null, blocked: null, googleIncluded: false }; },
    async sendReviewWhatsApp(orderId) {
      await wait();
      const was = reviewSent.get(orderId);
      if (was) return { outcome: 'already', message: 'Already sent.', sent: was };
      const sent: ReviewSent = { at: new Date().toISOString(), byName: 'You', status: 'sent' };
      reviewSent.set(orderId, sent);
      return { outcome: 'sent', message: 'Review request sent on WhatsApp.', sent };
    },
  };
}
