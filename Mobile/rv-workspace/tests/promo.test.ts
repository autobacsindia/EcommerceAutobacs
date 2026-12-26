import { createPromoApi, promoPaths } from '../src/api/promo';
import type { Http } from '../src/api/http';
import { qrBadge, qrBody, qrDraftOf, qrDraftProblem, qrLink, QR_MOVES, qrRows, ruleLines, runs, slugOf, type QrCampaign, type QrRules } from '../src/lib/qrCoupons';
import { accessFor } from '../src/lib/roles';
import type { Me } from '../src/api/types';

const c: QrCampaign = { id: 'q1', slug: 'gift', name: 'Gift', headline: '', status: 'live', startsAt: '2026-12-21T18:30:00Z', endsAt: '2026-12-31T18:29:59Z', maxCoupons: 500, destination: '', createdAt: '2026-12-22T00:00:00Z' };
const rules: QrRules = { minOrder: 1000, topOrder: 9999, highestDiscount: 100, phoneRule: 'campaign', defaultMaxCoupons: 300, bands: [{ id: 'a', from: 1000, below: 5000, percent: 1 }, { id: 'b', from: 5000, below: null, percent: 2 }] };
const who = (team: string, isHead = false) => accessFor({ role: 'staff', staff: { team, teamLabel: team, isHead, roleLabel: null, canSell: team === 'sales' } } as unknown as Pick<Me, 'role' | 'staff'>);

describe('who may do what', () => {
  test('GTM and marketing see QR coupons; only marketing and the admin change them', () => {
    expect([who('sales').qrCoupons, who('sales').qrEdit, who('sales', true).qrEdit]).toEqual([true, false, false]);
    expect([who('marketing').qrCoupons, who('marketing').qrEdit]).toEqual([true, true]);
    for (const t of ['accounts', 'procurement', 'operations', 'developer']) expect([who(t).qrCoupons, who(t).qrEdit, who(t).productQuestions]).toEqual([false, false, false]);
    const admin = accessFor({ role: 'admin', staff: null } as unknown as Me);
    expect([admin.qrCoupons, admin.qrEdit, admin.productQuestions]).toEqual([true, true, true]);
  });
  test('product questions are GTM’s, not marketing’s', () => {
    expect([who('sales').productQuestions, who('marketing').productQuestions]).toEqual([true, false]);
  });
});

describe('QR code', () => {
  test('a square with the three finder corners, the same every time', () => {
    const rows = qrRows(qrLink('gift', 'poster'));
    expect(rows.every((r) => r.length === rows.length)).toBe(true);
    const n = rows.length;
    for (const [y, x] of [[0, 0], [0, n - 7], [n - 7, 0]]) expect(rows[y].slice(x, x + 7)).toEqual(Array(7).fill(true));
    expect(qrRows(qrLink('gift', 'poster'))).toEqual(rows);
  });
  test('runs put a row back together', () => {
    const row = [true, true, false, true];
    expect(runs(row)).toEqual([{ dark: true, length: 2 }, { dark: false, length: 1 }, { dark: true, length: 1 }]);
    expect(runs([])).toEqual([]);
  });
  test('the address is the panel’s', () => expect(qrLink('gift', 'poster')).toBe('https://autobacsindia.com/q/gift?s=poster'));
});

describe('the campaign', () => {
  test('live after its last day reads Ended', () => {
    expect(qrBadge(c, Date.parse('2026-12-31T18:00:00Z')).label).toBe('Live');
    expect(qrBadge(c, Date.parse('2027-01-01T00:00:00Z')).label).toBe('Ended');
    expect(qrBadge({ status: 'paused', endsAt: null }).label).toBe('Paused');
  });
  test('stopping says that coupons already given stop too', () => {
    for (const s of ['live', 'paused'] as const) expect(QR_MOVES[s].find((m) => m.to === 'off')?.ask).toMatch(/already have will stop/);
  });
  test('dates are India days, whole days; an unchanged edit sends the same days', () => {
    const d = qrDraftOf(c, rules);
    expect([d.start, d.end, d.max, d.home]).toEqual(['2026-12-22', '2026-12-31', '500', true]);
    expect(qrBody(d)).toMatchObject({ startsAt: '2026-12-22T00:00:00+05:30', endsAt: '2026-12-31T23:59:59+05:30', maxCoupons: 500 });
    expect(qrBody(qrDraftOf(null, rules))).toMatchObject({ startsAt: null, endsAt: null, maxCoupons: 300 });
  });
  test('what must be right before saving', () => {
    const ok = { ...qrDraftOf(null, rules), name: 'New Year 2027', slug: slugOf('New Year 2027!') };
    expect(ok.slug).toBe('new-year-2027');
    expect(qrDraftProblem(ok)).toBe('');
    expect(qrDraftProblem({ ...ok, name: 'N' })).toMatch(/name/);
    expect(qrDraftProblem({ ...ok, slug: '' })).toMatch(/link/);
    expect(qrDraftProblem({ ...ok, start: '2027-01-05', end: '2027-01-01' })).toMatch(/before/);
    expect(qrDraftProblem({ ...ok, max: '0' })).toMatch(/how many/);
  });
  test('the rules are the server’s table in words', () => {
    const lines = ruleLines(rules);
    expect(lines[0]).toBe('₹1,000 to ₹4,999: 1% of the order');
    expect(lines[1]).toBe('₹5,000 to ₹9,999: 2% of the order, but never less than ₹50');
  });
});

describe('requests', () => {
  const calls: unknown[][] = [];
  const say = (m: string) => async (...a: unknown[]) => { calls.push([m, ...a]); return { campaign: c }; };
  const api = createPromoApi({ get: say('GET'), post: say('POST'), put: say('PUT'), patch: say('PATCH') } as unknown as Http);
  beforeEach(() => { calls.length = 0; });
  test('paths', () => {
    expect(promoPaths.registrations('q1', { cursor: 'a b', search: ' ' })).toBe('/staff/qr-campaigns/q1/registrations?cursor=a%20b');
    expect(promoPaths.questions('pending')).toBe('/product-questions/admin?status=pending&limit=20');
  });
  test('a status change sends the status alone; an edit never sends the link name', async () => {
    await api.setQrStatus('q1', 'paused');
    await api.updateQr('q1', qrBody(qrDraftOf(c, rules)));
    expect(calls[0]).toEqual(['PATCH', '/staff/qr-campaigns/q1', { status: 'paused' }]);
    expect(calls[1][2]).not.toHaveProperty('slug');
  });
  test('answering publishes; rejecting sends nothing else', async () => {
    await api.answerQuestion('x', ' Yes ');
    await api.rejectQuestion('x');
    expect(calls).toEqual([['PUT', '/product-questions/x/answer', { answer: 'Yes', isPublic: true }], ['PUT', '/product-questions/x/reject', {}]]);
  });
});
