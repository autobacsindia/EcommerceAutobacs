/**
 * New-lead phone alerts (services/leadAutoAssign/leadAlerts.js):
 *   - one alert per lead per person, whatever retries or sweeps happen
 *   - one reminder after 15 office minutes when the person has not opened the lead —
 *     only one; none once opened; none once the lead is someone else's
 *   - nobody has the lead (hand-out off): the GTM head + GTM leads in office hours
 *   - outside office hours: the on-call person (a setting), else the GTM head
 *   - only staff are ever told
 */
import { jest } from '@jest/globals';

const dbHandler = await import('./db-handler.js');
const { default: User } = await import('../models/User.js');
const { default: MetaLead } = await import('../models/MetaLead.js');
const { default: Lead } = await import('../models/Lead.js');
const { default: LeadAlert } = await import('../models/LeadAlert.js');
const { default: LeadAutoAssignState } = await import('../models/LeadAutoAssignState.js');
const { runLeadAutoAssignSweep } = await import('../services/leadAutoAssign/index.js');
const {
  alertLeadGiven, alertUnassignedLeads, sendLeadReminders, markLeadOpened, getOnCall, setOnCall,
  unassignedBundle, reminderBundle,
} = await import('../services/leadAutoAssign/leadAlerts.js');
const { setCompanyDays } = await import('../config/companyHolidays.js');
const { firstName } = await import('../services/leadAutoAssign/alerts.js');
const { getMetaLead } = await import('../services/metaLeadService.js');

jest.setTimeout(60000);
const ist = (s) => new Date(`${s}+05:30`);
const at = (hhmm, day = '2026-11-17') => ist(`${day}T${hhmm}:00`); // Tuesday
const SUNDAY = '2026-11-22';
const ENV = { ...process.env };

let n = 0;
async function person(name, staff = {}, role = 'staff') {
  n += 1;
  return User.create({
    name, email: `na${n}@autobacs.test`, phone: `93000000${String(n).padStart(2, '0')}`, passwordHash: 'x', role,
    ...(role === 'staff' && { staff: { active: true, isHead: false, team: 'sales', subRole: 'executive', ...staff } }),
  });
}
async function metaLead(arrived, name = 'Asha Customer') {
  n += 1;
  const doc = await MetaLead.create({ sheetKey: `n:${n}`, metaLeadId: `n:${n}`, tab: 'thar', product: 'Thar grill', name, sortAt: arrived, phone: `+9198722${String(n).padStart(5, '0')}` });
  await MetaLead.collection.updateOne({ _id: doc._id }, { $set: { createdAt: arrived } });
  return doc;
}
const instagramLead = (arrived) => {
  n += 1;
  return Lead.create({
    identityKey: `phone:98722${String(n).padStart(5, '0')}`, phone: `98722${String(n).padStart(5, '0')}`, name: 'Ravi Kumar',
    sources: [{ type: 'instagram_comment', capturedAt: arrived }], primarySource: 'instagram_comment', cycleStartedAt: arrived,
  });
};

function recorder() {
  const pops = [];
  const lines = [];
  return {
    pops, lines,
    deps: {
      send: async (recipients, message) => { pops.push({ to: recipients.map((r) => String(r.userId)), url: recipients[0]?.url, ...message }); return recipients.length; },
      notify: async (rows) => { lines.push(...rows.map((r) => ({ ...r, user: String(r.user) }))); return { written: rows.length }; },
    },
  };
}
const to = (pops) => pops.flatMap((p) => p.to).sort();
const ids = (...people) => people.map((p) => String(p._id)).sort();
const metaRow = (lead) => ({ source: 'meta', leadId: String(lead._id), name: lead.name, product: lead.product, tab: lead.tab });

let akash; let abhijeet; let headUser; let gtmLead; let admin;
beforeEach(async () => {
  process.env.LEAD_AUTO_ASSIGN = 'off'; // what production runs today
  await LeadAutoAssignState.create({ _id: 'state', since: ist('2026-11-01T00:00:00') });
  await LeadAlert.create({ _id: 'state', since: ist('2026-11-01T00:00:00') });
  akash = await person('Akash');
  abhijeet = await person('Abhijeet');
  headUser = await person('Head', { isHead: true, subRole: undefined });
  gtmLead = await person('Leela', { subRole: 'lead' });
  admin = await person('Admin', {}, 'admin');
});
afterEach(async () => { process.env = { ...ENV }; await dbHandler.clearDatabase(); });

describe('a lead given to a seller', () => {
  it('alerts the seller once per lead, with first name, source and product; a tap opens the lead', async () => {
    const lead = await metaLead(at('11:50'));
    const r = recorder();
    expect(await alertLeadGiven(metaRow(lead), akash._id, headUser, at('12:00'), r.deps)).toBe(true);
    expect(await alertLeadGiven(metaRow(lead), akash._id, headUser, at('12:00'), r.deps)).toBe(false); // retry
    expect(await alertLeadGiven(metaRow(lead), akash._id, admin, at('12:30'), r.deps)).toBe(false); // given again
    expect(r.pops).toEqual([expect.objectContaining({ to: [String(akash._id)], title: 'Head gave you a Meta lead', url: '/team/meta-leads?view=mine' })]);
    expect(r.pops[0].body).toBe('Asha · Meta · Thar grill (thar). Please call or message them now.');
    expect(r.lines).toEqual([expect.objectContaining({ user: String(akash._id), kind: 'lead_assigned', path: `/meta-leads/${lead._id}` })]);
    expect(JSON.stringify(r)).not.toMatch(/Customer|98722/);
  });

  it('nobody is alerted for giving a lead to themselves', async () => {
    const lead = await metaLead(at('11:50'));
    const r = recorder();
    expect(await alertLeadGiven(metaRow(lead), headUser._id, headUser, at('12:00'), r.deps)).toBe(false);
    expect(r.pops).toHaveLength(0);
  });

  it('an automatic hand-out alerts the seller once across sweeps', async () => {
    delete process.env.LEAD_AUTO_ASSIGN;
    await metaLead(at('11:50'));
    const r = recorder();
    await runLeadAutoAssignSweep(at('12:00'), r.deps);
    await runLeadAutoAssignSweep(at('12:01'), r.deps);
    const sellers = to(r.pops);
    expect(sellers).toHaveLength(1);
    expect(await LeadAlert.countDocuments({ _id: /^a\|/ })).toBe(1);
  });
});

describe('the one reminder', () => {
  it('fires once, 15 office minutes later, while the seller has not opened the lead', async () => {
    const lead = await metaLead(at('11:50'));
    await MetaLead.updateOne({ _id: lead._id }, { $set: { followingUpBy: akash._id, followingUpName: 'Akash' } });
    await alertLeadGiven(metaRow(lead), akash._id, headUser, at('12:00'), recorder().deps);

    const r = recorder();
    await sendLeadReminders(at('12:14'), r.deps);
    expect(r.pops).toHaveLength(0);
    await sendLeadReminders(at('12:15'), r.deps);
    await sendLeadReminders(at('12:16'), r.deps);
    await sendLeadReminders(at('15:00'), r.deps);
    expect(r.pops).toEqual([expect.objectContaining({ to: [String(akash._id)], title: 'Reminder: you have not opened this lead yet' })]);
    expect(r.pops[0].body).toMatch(/^Asha · Meta · Thar grill \(thar\)\./);
    expect(r.lines[0].path).toBe(`/meta-leads/${lead._id}`);
  });

  it('counts office minutes only: given at 5:55 pm, reminded at 10:10 am the next working day', async () => {
    const lead = await metaLead(at('17:50'));
    await MetaLead.updateOne({ _id: lead._id }, { $set: { followingUpBy: akash._id } });
    await alertLeadGiven(metaRow(lead), akash._id, headUser, at('17:55'), recorder().deps);
    const r = recorder();
    await sendLeadReminders(at('18:10'), r.deps);
    await sendLeadReminders(at('10:09', '2026-11-18'), r.deps);
    expect(r.pops).toHaveLength(0);
    await sendLeadReminders(at('10:10', '2026-11-18'), r.deps);
    expect(r.pops).toHaveLength(1);
  });

  it('is cancelled when the seller opens the lead (the real detail screen)', async () => {
    const lead = await metaLead(at('11:50'));
    await MetaLead.updateOne({ _id: lead._id }, { $set: { followingUpBy: akash._id } });
    await alertLeadGiven(metaRow(lead), akash._id, headUser, at('12:00'), recorder().deps);
    await getMetaLead(akash, String(lead._id));
    await new Promise((resolve) => { setTimeout(resolve, 50); }); // the open is recorded in the background
    const r = recorder();
    await sendLeadReminders(at('12:30'), r.deps);
    expect(r.pops).toHaveLength(0);
  });

  it('someone else opening it does not cancel the seller’s reminder', async () => {
    const lead = await metaLead(at('11:50'));
    await MetaLead.updateOne({ _id: lead._id }, { $set: { followingUpBy: akash._id } });
    await alertLeadGiven(metaRow(lead), akash._id, headUser, at('12:00'), recorder().deps);
    await markLeadOpened('meta', String(lead._id), abhijeet._id);
    const r = recorder();
    await sendLeadReminders(at('12:30'), r.deps);
    expect(to(r.pops)).toEqual(ids(akash));
  });

  it('is dropped when the lead is no longer theirs', async () => {
    const lead = await metaLead(at('11:50'));
    await MetaLead.updateOne({ _id: lead._id }, { $set: { followingUpBy: akash._id } });
    await alertLeadGiven(metaRow(lead), akash._id, headUser, at('12:00'), recorder().deps);
    await MetaLead.updateOne({ _id: lead._id }, { $set: { followingUpBy: abhijeet._id } });
    const r = recorder();
    const res = await sendLeadReminders(at('12:30'), r.deps);
    expect(r.pops).toHaveLength(0);
    expect(res.dropped).toBe(1);
    expect(await LeadAlert.countDocuments({ _id: /^r\|/ })).toBe(0); // nothing left pending
  });

  it('two sweeps at once send it once', async () => {
    const lead = await metaLead(at('11:50'));
    await MetaLead.updateOne({ _id: lead._id }, { $set: { followingUpBy: akash._id } });
    await alertLeadGiven(metaRow(lead), akash._id, headUser, at('12:00'), recorder().deps);
    const r = recorder();
    await Promise.all([sendLeadReminders(at('12:15'), r.deps), sendLeadReminders(at('12:15'), r.deps)]);
    expect(r.pops).toHaveLength(1);
  });
});

describe('nobody has the lead yet (hand-out off)', () => {
  it('office hours: the GTM head and the GTM leads, once — never executives or the admin', async () => {
    const lead = await instagramLead(at('11:58'));
    const r = recorder();
    await runLeadAutoAssignSweep(at('12:00'), r.deps);
    await runLeadAutoAssignSweep(at('12:01'), r.deps);
    await alertUnassignedLeads(at('12:02'), {}, r.deps);
    expect(to(r.pops)).toEqual(ids(headUser, gtmLead));
    expect(r.pops[0]).toEqual(expect.objectContaining({ title: 'New Instagram lead: nobody has it yet', url: '/team/leads?view=free' }));
    expect(r.pops[0].body).toBe('Ravi · Instagram comment. Take it, or give it to someone in the team.');
    expect(r.lines[0].path).toBe(`/leads/${lead._id}`);
  });

  it('their reminder: once, only while nobody has taken it', async () => {
    const taken = await metaLead(at('11:58'));
    await metaLead(at('11:59'), 'Mohan Das');
    await alertUnassignedLeads(at('12:00'), {}, recorder().deps);
    await MetaLead.updateOne({ _id: taken._id }, { $set: { followingUpBy: akash._id } });
    const r = recorder();
    await sendLeadReminders(at('12:15'), r.deps);
    await sendLeadReminders(at('12:16'), r.deps);
    expect(to(r.pops)).toEqual(ids(headUser, gtmLead));
    expect(r.pops[0].body).toMatch(/^Mohan · Meta/);
  });

  it('is not sent while the automatic hand-out is giving leads out (the seller is told instead)', async () => {
    delete process.env.LEAD_AUTO_ASSIGN;
    await metaLead(at('11:58'));
    const r = recorder();
    await runLeadAutoAssignSweep(at('12:00'), r.deps);
    expect(to(r.pops)).not.toContain(String(headUser._id));
    expect(to(r.pops)).not.toContain(String(gtmLead._id));
  });

  it('a lead from before the alerts started is never alerted', async () => {
    await LeadAlert.deleteOne({ _id: 'state' });
    await metaLead(at('11:00'));
    const r = recorder();
    await alertUnassignedLeads(at('12:00'), {}, r.deps);
    expect(r.pops).toHaveLength(0);
  });
});

describe('after days off with nobody on call', () => {
  // New Year 2027: no GTM head and no on-call person, so leads waited through the holiday.
  // Those from the first evening were over 24 hours old at reopening and never alerted anyone.
  const HOLIDAY = '2026-11-17'; // Tuesday
  const BACK = '2026-11-18';
  beforeEach(async () => {
    setCompanyDays({ holidays: [{ date: HOLIDAY, name: 'Test holiday' }] });
    await User.updateOne({ _id: headUser._id }, { $set: { 'staff.active': false } });
  });
  afterEach(() => setCompanyDays());

  it('every lead since the office last closed reaches the GTM leads at opening, in one alert, once', async () => {
    await metaLead(at('15:00', '2026-11-16'), 'Before'); // in office hours, already over 24 h: as before
    await metaLead(at('21:00', '2026-11-16'), 'Evening');
    await instagramLead(at('23:00', '2026-11-16'));
    await metaLead(at('12:00', HOLIDAY), 'Holiday');
    const r = recorder();
    expect(await alertUnassignedLeads(at('12:00', HOLIDAY), {}, r.deps)).toEqual({ leads: 0, people: 0 });
    expect(await alertUnassignedLeads(at('11:00', BACK), {}, r.deps)).toEqual({ leads: 3, people: 1 });
    await alertUnassignedLeads(at('11:01', BACK), {}, r.deps);
    expect(to(r.pops)).toEqual(ids(gtmLead));
    expect(r.pops[0].title).toBe('3 new leads: nobody has them yet');
  });

  it('a long list of leads already alerted does not hide a new one', async () => {
    for (let i = 0; i < 101; i += 1) await metaLead(at('21:00', '2026-11-16'));
    const r = recorder();
    await alertUnassignedLeads(at('11:00', BACK), {}, r.deps);
    await metaLead(at('11:30', BACK), 'Newest');
    expect((await alertUnassignedLeads(at('11:31', BACK), {}, r.deps)).leads).toBe(1);
  });
});

describe('outside office hours', () => {
  it('no on-call person set: the GTM head only', async () => {
    await metaLead(at('20:10'));
    const r = recorder();
    await runLeadAutoAssignSweep(at('20:11'), r.deps);
    expect(to(r.pops)).toEqual(ids(headUser));
    expect(r.pops[0].title).toBe('New Meta lead (after office hours): nobody has it yet');
    expect(r.pops[0].body).toMatch(/Please call or message them now\.$/);
  });

  it('the on-call person, evenings and Sundays — also when automatic hand-out is on', async () => {
    delete process.env.LEAD_AUTO_ASSIGN;
    await setOnCall(admin, { userId: String(abhijeet._id) });
    await metaLead(at('19:00'));
    await metaLead(at('11:00', SUNDAY));
    const r = recorder();
    await runLeadAutoAssignSweep(at('19:01'), r.deps);
    await runLeadAutoAssignSweep(at('11:01', SUNDAY), r.deps);
    expect(r.pops.map((p) => p.to)).toEqual([[String(abhijeet._id)], [String(abhijeet._id)]]);
  });

  it('an on-call person who has left falls back to the GTM head', async () => {
    await setOnCall(admin, { userId: String(abhijeet._id) });
    await User.updateOne({ _id: abhijeet._id }, { $set: { 'staff.active': false } });
    await metaLead(at('21:00'));
    const r = recorder();
    await alertUnassignedLeads(at('21:01'), {}, r.deps);
    expect(to(r.pops)).toEqual(ids(headUser));
  });
});

describe('the on-call setting', () => {
  it('the admin picks a GTM member or clears it; the GTM head can see it; others cannot', async () => {
    expect((await getOnCall(admin)).userId).toBeNull();
    const set = await setOnCall(admin, { userId: String(akash._id) });
    expect(set).toEqual(expect.objectContaining({ userId: String(akash._id), name: 'Akash', updatedByName: 'Admin' }));
    expect(set.choices.map((c) => c.name)).toEqual(expect.arrayContaining(['Akash', 'Head', 'Leela']));
    expect((await getOnCall(headUser)).userId).toBe(String(akash._id));
    await expect(setOnCall(headUser, { userId: String(akash._id) })).rejects.toMatchObject({ statusCode: 403 });
    await expect(getOnCall(akash)).rejects.toMatchObject({ statusCode: 403 });
    await expect(setOnCall(admin, { userId: String(admin._id) })).rejects.toMatchObject({ statusCode: 400 });
    expect((await setOnCall(admin, { userId: '' })).userId).toBeNull();
  });
});

describe('cost', () => {
  it('the every-minute reminder read rides the primary key (an _id range), never a collection scan', async () => {
    const plan = await LeadAlert.find({ _id: { $gte: 'r|', $lt: 'r}' }, dueAt: { $lte: new Date() } }).sort({ dueAt: 1 }).limit(100).explain('queryPlanner');
    const text = JSON.stringify(plan.queryPlanner.winningPlan);
    expect(text).toMatch(/IXSCAN/);
    expect(text).not.toMatch(/COLLSCAN/);
  });
});

describe('wording (pure)', () => {
  it('first name only; a number or handle typed as the name is left out', () => {
    expect(firstName('Asha Customer')).toBe('Asha');
    expect(firstName('  ')).toBe('');
    expect(firstName('9876543210')).toBe('');
    expect(firstName('@thar_fan')).toBe('');
  });

  it('bundles several leads into one alert', () => {
    const leads = [1, 2, 3, 4].map((i) => ({ source: 'meta', leadId: `l${i}`, name: `P${i} X`, product: 'Grill', tab: 'thar' }));
    expect(unassignedBundle(leads, 'oncall', at('20:00'))).toEqual(expect.objectContaining({ title: '4 new leads (after office hours): nobody has them yet', path: '/meta-leads' }));
    expect(reminderBundle(leads, at('12:00')).title).toBe('Reminder: 4 leads not opened yet');
    expect(reminderBundle(leads, at('12:00')).text).toMatch(/; and 1 more\./);
  });
});
