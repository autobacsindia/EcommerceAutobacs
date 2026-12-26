/**
 * Resolve / reopen a lead (owner, 2026-12-27), on Website and Meta leads alike:
 *  - the person following up, the GTM head and admin may; a lead nobody has: head/admin
 *  - it leaves the open lists, overdue counts and calendar, and shows under Resolved
 *  - nothing is deleted: who, when, why and every earlier line stay
 *  - a double tap closes it once; two people at once cannot both win
 *  - reopening gives it back to the same person, or frees it when they have left
 *  - never counts toward the daily target, never touches a quotation
 */
import { jest } from '@jest/globals';
import bcrypt from 'bcryptjs';

const { default: request } = await import('supertest');
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: Lead } = await import('../models/Lead.js');
const { default: MetaLead } = await import('../models/MetaLead.js');
const { default: leadSyncService } = await import('../services/leadSyncService.js');
const { panelValues } = await import('../services/metaLeadSheetWriter.js');

const API = '/api/v1/staff';
const NEXT = () => new Date(Date.now() + 2 * 86_400_000).toISOString();

jest.setTimeout(120000);
beforeAll(async () => { await dbHandler.connect(); });
afterEach(async () => { await dbHandler.clearDatabase(); });
afterAll(async () => {
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});

let n = 0;
async function login(staff, role = 'staff') {
  n += 1;
  const email = `rs${n}@autobacs.test`;
  const password = 'SecurePass123!';
  const user = await User.create({
    name: `Person ${n}`, email, phone: `94000000${String(n).padStart(2, '0')}`, passwordHash: await bcrypt.hash(password, 4),
    role, ...(role === 'staff' && { staff: { active: true, ...staff } }),
  });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password });
  const token = (res.headers['set-cookie'] || []).find((c) => c.startsWith('accessToken=')).split(';')[0].slice('accessToken='.length);
  return { user, auth: { Authorization: `Bearer ${token}` } };
}
const exec = () => login({ team: 'sales', isHead: false, subRole: 'executive' });
const head = () => login({ team: 'sales', isHead: true });
const admin = () => login(null, 'admin');

let k = 0;
const makeLead = (over = {}) => {
  k += 1;
  const p = `98200${String(k).padStart(5, '0')}`;
  return Lead.create({
    name: `Customer ${k}`, phone: p, identityKey: `phone:${p}`, primarySource: 'payment_failed', status: 'new',
    sources: [{ type: 'payment_failed', snapshot: { total: 1000, itemCount: 1 } }], ...over,
  });
};
const makeMeta = (over = {}) => {
  k += 1;
  const at = new Date();
  return MetaLead.create({ sheetKey: `r${k}`, tab: 'jimny', leadDate: at, sortAt: at, name: `Meta ${k}`, ...over });
};

const KINDS = [['website', 'leads', makeLead, Lead], ['Meta', 'meta-leads', makeMeta, MetaLead]];
const post = (who, path, body = {}) => request(app).post(`${API}/${path}`).set(who.auth).send(body);
const get = (who, path) => request(app).get(`${API}/${path}`).set(who.auth);
const ids = (res) => res.body.leads.map((l) => l.id);
const WHY = { reason: 'wrong_number' };

describe.each(KINDS)('%s leads', (_label, path, make, Model) => {
  const taken = async (who) => {
    const lead = await make();
    await post(who, `${path}/${lead._id}/follow-up`).expect(200);
    await post(who, `${path}/${lead._id}/follow-ups`, { status: 'no_response', nextAt: NEXT(), note: 'Rang twice' }).expect(200);
    return lead;
  };
  const log = async (id) => { const d = await Model.findById(id).lean(); return d.activities ?? d.followUpLog; };

  it('leaves the open lists and the overdue count, shows under Resolved, and keeps its history', async () => {
    const a = await exec();
    const lead = await taken(a);
    await Model.updateOne({ _id: lead._id }, { $set: { nextFollowUpAt: new Date(Date.now() - 3_600_000) } });
    const overdue = async () => (await get(a, 'sales-activity/me').expect(200)).body;
    const before = JSON.stringify(await overdue());

    const res = await post(a, `${path}/${lead._id}/resolve`, { reason: 'bought_elsewhere', note: 'Local shop' }).expect(200);
    expect(res.body).toMatchObject({ outcome: 'resolved', lead: { resolved: { reason: 'bought_elsewhere', label: 'Bought elsewhere', note: 'Local shop', by: a.user.name } } });

    for (const view of ['all', 'free', 'mine']) expect(ids(await get(a, `${path}?view=${view}`).expect(200))).toEqual([]);
    expect(ids(await get(a, `${path}?view=resolved`).expect(200))).toEqual([String(lead._id)]);
    const doc = await Model.findById(lead._id).lean();
    expect(doc.nextFollowUpAt).toBeNull();
    expect(JSON.stringify(await overdue())).not.toBe(before);

    const open = await get(a, `${path}/${lead._id}`).expect(200);
    const history = JSON.stringify(open.body.lead.history);
    ['Rang twice', 'Local shop', 'Resolved'].forEach((t) => expect(history).toContain(t));
  });

  it('adds nothing to the daily target', async () => {
    const a = await exec();
    const lead = await taken(a);
    const day = async () => { const b = (await get(a, 'sales-activity/me').expect(200)).body; return JSON.stringify(b).replace(/"overdue[^,}]*/g, ''); };
    const before = await day();
    await post(a, `${path}/${lead._id}/resolve`, WHY).expect(200);
    expect(await day()).toBe(before);
  });

  it('only the person following up, the head and admin; a free lead needs the head or admin', async () => {
    const [a, b, h, ad] = [await exec(), await exec(), await head(), await admin()];
    const outsider = await login({ team: 'procurement', isHead: false });
    const lead = await taken(a);
    await post(b, `${path}/${lead._id}/resolve`, WHY).expect(403);
    await post(outsider, `${path}/${lead._id}/resolve`, WHY).expect(403);
    expect((await Model.findById(lead._id).lean()).resolution).toBeNull();
    await post(h, `${path}/${lead._id}/resolve`, WHY).expect(200);
    await post(b, `${path}/${lead._id}/reopen`).expect(403);
    await post(a, `${path}/${lead._id}/reopen`).expect(200);

    const free = await make();
    const refused = await post(a, `${path}/${free._id}/resolve`, WHY).expect(409);
    expect(refused.body.outcome).toBe('not_following');
    await post(ad, `${path}/${free._id}/resolve`, WHY).expect(200);
  });

  it('needs a known reason; Other needs a note', async () => {
    const h = await head();
    const lead = await make();
    for (const body of [{}, { reason: 'bored' }, { reason: 'other' }, { reason: 'other', note: '   ' }]) {
      await post(h, `${path}/${lead._id}/resolve`, body).expect(400);
    }
    await post(h, `${path}/${lead._id}/resolve`, { reason: 'other', note: 'Asked us to stop' }).expect(200);
  });

  it('a double tap, and two people at once, close it once', async () => {
    const [a, h] = [await exec(), await head()];
    const lead = await taken(a);
    const res = await Promise.all([a, a, h].map((w) => post(w, `${path}/${lead._id}/resolve`, WHY)));
    expect(res.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(res.map((r) => r.body.outcome).sort()).toEqual(['already_resolved', 'already_resolved', 'resolved']);
    expect((await log(lead._id)).filter((e) => e.type === 'resolve')).toHaveLength(1);
  });

  it('resolving while the head moves it: one of the two wins, never both', async () => {
    const [a, b, h] = [await exec(), await exec(), await head()];
    const lead = await taken(a);
    await Promise.all([post(a, `${path}/${lead._id}/resolve`, WHY), post(h, `${path}/${lead._id}/reassign`, { userId: String(b.user._id) })]);
    const doc = await Model.findById(lead._id).lean();
    expect((await log(lead._id)).filter((e) => e.type === 'resolve')).toHaveLength(doc.resolution ? 1 : 0);
  });

  it('a resolved lead cannot be followed up until it is opened again', async () => {
    const a = await exec();
    const lead = await taken(a);
    await post(a, `${path}/${lead._id}/resolve`, WHY).expect(200);
    await post(a, `${path}/${lead._id}/follow-ups`, { status: 'responded', nextAt: NEXT() }).expect(409);
  });

  it('reopen: same person, a follow-up due, off the Resolved list; twice is one', async () => {
    const a = await exec();
    const lead = await taken(a);
    await post(a, `${path}/${lead._id}/resolve`, WHY).expect(200);
    const res = await Promise.all([1, 2].map(() => post(a, `${path}/${lead._id}/reopen`)));
    expect(res.map((r) => r.body.outcome).sort()).toEqual(['already_open', 'reopened']);
    expect(ids(await get(a, `${path}?view=mine`).expect(200))).toEqual([String(lead._id)]);
    expect(ids(await get(a, `${path}?view=resolved`).expect(200))).toEqual([]);
    const doc = await Model.findById(lead._id).lean();
    expect(doc.nextFollowUpAt.getTime()).toBeGreaterThan(Date.now());
    expect((await log(lead._id)).filter((e) => ['resolve', 'reopen'].includes(e.type)).map((e) => e.type)).toEqual(['resolve', 'reopen']);
  });

  it('reopened after its person left: free for anyone', async () => {
    const [a, h] = [await exec(), await head()];
    const lead = await taken(a);
    await post(a, `${path}/${lead._id}/resolve`, WHY).expect(200);
    await User.updateOne({ _id: a.user._id }, { $set: { 'staff.active': false } });
    await post(h, `${path}/${lead._id}/reopen`).expect(200);
    expect(ids(await get(h, `${path}?view=free`).expect(200))).toEqual([String(lead._id)]);
    expect((await Model.findById(lead._id).lean()).nextFollowUpAt).toBeNull();
  });

  it('"Not interested" lands under Resolved, and can be opened again', async () => {
    const a = await exec();
    const lead = await taken(a);
    await post(a, `${path}/${lead._id}/follow-ups`, { status: 'not_interested', note: 'Too costly' }).expect(200);
    const list = await get(a, `${path}?view=resolved`).expect(200);
    expect(list.body.leads[0].resolved).toMatchObject({ reason: 'not_interested', by: a.user.name });
    await post(a, `${path}/${lead._id}/reopen`).expect(200);
    expect(ids(await get(a, `${path}?view=mine`).expect(200))).toEqual([String(lead._id)]);
  });

  it('pages through every resolved lead once', async () => {
    const h = await head();
    const leads = [];
    for (let i = 0; i < 30; i += 1) leads.push(await make());
    const at = Date.now();
    await Promise.all(leads.map((l, i) => Model.updateOne({ _id: l._id }, {
      // Three share each moment: the tie-breaker must hold.
      $set: { resolution: { at: new Date(at - Math.floor(i / 3) * 1000), reason: 'duplicate' }, ...(Model === Lead && { status: 'lost' }) },
    })));
    const seen = [];
    let cursor = '';
    do {
      const res = await get(h, `${path}?view=resolved${cursor ? `&cursor=${cursor}` : ''}`).expect(200);
      seen.push(...ids(res));
      cursor = res.body.nextCursor;
    } while (cursor && seen.length < 100);
    expect(seen).toHaveLength(30);
    expect(new Set(seen).size).toBe(30);
  });

  it('the form shows the reasons and the customer\'s other open lead', async () => {
    const h = await head();
    const phone = '9820099999';
    const lead = await make({ phone, ...(Model === MetaLead ? { phoneKey: phone } : { identityKey: 'phone:x1' }) });
    await makeLead({ phone, identityKey: 'phone:x2' });
    await makeMeta({ phone, phoneKey: phone });
    const res = await get(h, `${path}/${lead._id}/resolve`).expect(200);
    expect(res.body.reasons).toHaveLength(6);
    expect(res.body.otherOpenLeads).toBe(2);
    expect(res.body.openQuotations).toEqual([]);
  });

  it('the sales inbox: gone from its tab, listed under Resolved', async () => {
    const a = await exec();
    const lead = await taken(a);
    await post(a, `${path}/${lead._id}/resolve`, WHY).expect(200);
    const rows = async (tab, view = 'all') => (await get(a, `sales-inbox?tab=${tab}&view=${view}`).expect(200)).body.rows.map((r) => r.id);
    expect(await rows('all')).toEqual([]);
    expect(await rows('resolved')).toEqual([String(lead._id)]);
    expect(await rows('resolved', 'mine')).toEqual([String(lead._id)]);
  });
});

describe('website leads only', () => {
  it('a sold lead can be neither resolved nor reopened', async () => {
    const h = await head();
    const lead = await makeLead({ status: 'won' });
    expect((await post(h, `leads/${lead._id}/resolve`, WHY).expect(409)).body.outcome).toBe('sold');
    expect((await post(h, `leads/${lead._id}/reopen`).expect(409)).body.outcome).toBe('sold');
    expect((await Lead.findById(lead._id).lean()).status).toBe('won');
  });

  it('marking it lost again in the CRM keeps who resolved it', async () => {
    const h = await head();
    const lead = await makeLead();
    await post(h, `leads/${lead._id}/resolve`, WHY).expect(200);
    await leadSyncService.applyLeadStatus(lead._id, 'lost', { actorId: h.user._id });
    expect((await Lead.findById(lead._id).lean()).resolution.byName).toBe(h.user.name);
  });
});

describe('Meta leads only', () => {
  it('a lead marked "Not interested" before Resolve existed counts as resolved, after the dated ones', async () => {
    const a = await exec();
    const old = await makeMeta({ followingUpBy: a.user._id, followingUpName: a.user.name, followUpStatus: 'not_interested', followUpStatusAt: new Date() });
    const h = await head();
    const fresh = await makeMeta();
    await post(h, `meta-leads/${fresh._id}/resolve`, WHY).expect(200);
    expect(ids(await get(a, 'meta-leads?view=resolved').expect(200))).toEqual([String(fresh._id), String(old._id)]);
    expect(ids(await get(a, 'meta-leads?view=mine').expect(200))).toEqual([]);
  });

  it('the Google Sheet is told', async () => {
    const h = await head();
    const lead = await makeMeta();
    await post(h, `meta-leads/${lead._id}/resolve`, { reason: 'other', note: 'Asked us to stop' }).expect(200);
    const doc = await MetaLead.findById(lead._id).lean();
    expect(doc.sheetDirty).toBe(true);
    expect(panelValues(doc)).toMatchObject({ status: 'Resolved: Other', note: 'Asked us to stop' });
  });
});
