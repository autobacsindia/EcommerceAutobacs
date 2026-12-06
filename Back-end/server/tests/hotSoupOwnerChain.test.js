/**
 * Who holds a step — pure, no database (services/followUp/people.js).
 *
 * Owner rule (2026-12-03): an admin is NEVER a holder, owner or assignee. Chain
 * for a step: the named person → an admin's assignment → the team's head → the
 * team's active members → Unassigned. A deactivated or deleted owner is no owner.
 * Escalations name the holder, never "you", and reach admins only for a step
 * only an admin can do (team 'admins': an approval) — owner, 2026-12-05.
 */
import mongoose from 'mongoose';
import { jest } from '@jest/globals';

jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => ({ add: async () => ({}) }), getOrderQueue: () => ({ add: async () => ({}) }),
  getSearchSyncQueue: () => ({ add: async () => ({}) }), enqueueNotification: () => {}, closeQueues: async () => {},
}));

const {
  loadPeople, resolveOwner, holdersOf, recipientsFor, effectiveOwner, holderName,
} = await import('../services/followUp/people.js');
const { buildAlert } = await import('../services/followUp/sweep.js');
const { summaryHref, groupByHolder } = await import('../services/hotSoup/summary.js');
const { heldBy } = await import('../services/hotSoup/items.js');

const oid = () => new mongoose.Types.ObjectId();
const staff = (name, team, { isHead = false, active = true } = {}) => ({ _id: oid(), name, role: 'staff', staff: { team, isHead, active } });
const admin = (name) => ({ _id: oid(), name, role: 'admin' });
const people = (users) => loadPeople({ findChatUsers: async () => users });
const step = (team, candidate, extra = {}) => ({ team, candidate: candidate ? { user: candidate._id } : null, acceptTeams: '*', ownerSource: 'holder', ...extra });

describe('the fallback chain', () => {
  const asha = staff('Asha', 'operations');
  const nevin = staff('Nevin', 'operations', { isHead: true });
  const ravi = staff('Ravi', 'operations');
  const boss = admin('Vyshnav');

  it('the named person, while active', async () => {
    const p = await people([asha, nevin, boss]);
    expect(resolveOwner(step('operations', asha), p)).toMatchObject({ user: asha._id, source: 'holder' });
  });

  it('an inactive or deleted named person → the team head', async () => {
    const gone = { ...asha, staff: { ...asha.staff, active: false } };
    const p = await people([gone, nevin, boss]);
    expect(resolveOwner(step('operations', gone), p)).toMatchObject({ user: nevin._id, source: 'team_head' });
    expect(resolveOwner(step('operations', { _id: oid() }), p)).toMatchObject({ user: nevin._id, source: 'team_head' });
  });

  it('no head → the team\'s active members together', async () => {
    const p = await people([asha, ravi, boss]);
    const owner = resolveOwner(step('operations', null), p);
    expect(owner).toEqual({ user: null, name: 'Operations team', team: 'operations', source: 'team' });
    expect(holdersOf(owner, p).map((u) => u.name)).toEqual(['Asha', 'Ravi']);
  });

  it('nobody → Unassigned, held by nobody', async () => {
    const p = await people([boss]);
    const owner = resolveOwner(step('hr', null), p);
    expect(owner).toMatchObject({ user: null, name: 'Unassigned', source: 'unassigned' });
    expect(holdersOf(owner, p)).toEqual([]);
  });

  it('an admin named on the item is never its holder', async () => {
    const p = await people([nevin, boss]);
    expect(resolveOwner(step('operations', boss), p)).toMatchObject({ user: nevin._id, source: 'team_head' });
    expect(resolveOwner(step('admins', boss), p).source).toBe('admin_to_act'); // a label, never the admin
  });

  it('an admin\'s assignment counts only when nobody valid is named, and only while the assignee is active', async () => {
    const p = await people([asha, ravi, nevin, boss]);
    expect(resolveOwner(step('operations', null), p, { user: ravi._id })).toMatchObject({ user: ravi._id, source: 'assigned' });
    expect(resolveOwner(step('operations', asha), p, { user: ravi._id })).toMatchObject({ user: asha._id, source: 'holder' });
    expect(resolveOwner(step('operations', null), p, { user: boss._id }).source).toBe('team_head'); // never an admin
    const p2 = await people([asha, nevin, boss]); // Ravi left
    expect(resolveOwner(step('operations', null), p2, { user: ravi._id }).source).toBe('team_head');
  });
});

describe('admin-only and head-only steps (owner, 2026-12-05)', () => {
  const sam = staff('Sam', 'sales');
  const bala = staff('Bala', 'sales');
  const sana = staff('Sana', 'sales', { isHead: true });
  const boss = admin('Vyshnav');
  const discount = (extra = {}) => step('sales', null, { stage: 'quotation.discount_approval', ...extra });

  it('an admin-only step reads "Admin to act": held by nobody, reminds nobody, escalates to admins', async () => {
    const p = await people([sam, sana, boss]);
    const owner = resolveOwner(step('admins', null, { stage: 'payment_request.admin_pay' }), p);
    expect(owner).toEqual({ user: null, name: 'Admin to act', team: 'admins', source: 'admin_to_act' });
    expect(holderName(owner)).toBe('Admin to act');
    expect(holdersOf(owner, p)).toEqual([]);
    expect(recipientsFor('remind', owner, 'admins', p, 'payment_request.admin_pay')).toEqual([]);
    expect(recipientsFor('head', owner, 'admins', p, 'payment_request.admin_pay').map((u) => u.name)).toEqual(['Vyshnav']);
  });

  it('a head-only step goes to the head, and never to the team when there is no head', async () => {
    expect(resolveOwner(discount(), await people([sam, bala, sana, boss]))).toMatchObject({ user: sana._id, source: 'team_head' });
    const noHead = await people([sam, bala, boss]);
    const owner = resolveOwner(discount(), noHead);
    expect(owner).toMatchObject({ user: null, name: 'Admin to act', team: 'sales', source: 'admin_to_act' });
    expect(holdersOf(owner, noHead)).toEqual([]);
    expect(recipientsFor('due', owner, 'sales', noHead, 'quotation.discount_approval')).toEqual([]);
    // Nobody else can approve it: it is the admin's approval, so it still escalates to them.
    expect(recipientsFor('head', owner, 'sales', noHead, 'quotation.discount_approval').map((u) => u.name)).toEqual(['Vyshnav']);
    // An ordinary sales step with no head still goes to the members.
    expect(resolveOwner(step('sales', null), noHead).source).toBe('team');
  });

  it('the head is never the holder of an approval on their own quotation', async () => {
    const p = await people([sam, sana, boss]);
    expect(resolveOwner(discount({ notUser: sana._id }), p).source).toBe('admin_to_act');
  });

  it('a stored "Admin to act" is re-checked: a head named since takes the step; admin-only stays', async () => {
    const stored = { user: null, name: 'Admin to act', team: 'sales', source: 'admin_to_act' };
    expect(effectiveOwner(stored, 'sales', await people([sam, boss]), 'quotation.discount_approval').source).toBe('admin_to_act');
    expect(effectiveOwner(stored, 'sales', await people([sam, sana, boss]), 'quotation.discount_approval')).toMatchObject({ user: sana._id });
    expect(effectiveOwner({ ...stored, team: 'admins' }, 'admins', await people([sana, boss])).source).toBe('admin_to_act');
  });

  it('a head-only step whose head left falls to "Admin to act", not to the members', async () => {
    const gone = { ...sana, staff: { ...sana.staff, active: false } };
    const p = await people([gone, sam, boss]);
    const held = { user: sana._id, name: 'Sana', team: 'sales', source: 'team_head' };
    expect(effectiveOwner(held, 'sales', p, 'quotation.discount_approval').source).toBe('admin_to_act');
  });
});

describe('admins never hold and are never reminded; only their own approvals escalate to them', () => {
  const nevin = staff('Nevin', 'operations', { isHead: true });
  const boss = admin('Vyshnav');

  it('holdersOf never returns an admin — not for an old "Admins" owner, not for an admin owner', async () => {
    const p = await people([nevin, boss]);
    expect(holdersOf({ user: null, source: 'admins' }, p)).toEqual([]);
    expect(holdersOf({ user: boss._id, source: 'holder' }, p)).toEqual([]);
  });

  it('old rows: "Admins" or an admin owner re-run the chain', async () => {
    const p = await people([nevin, boss]);
    expect(effectiveOwner({ user: null, name: 'Admins', source: 'admins' }, 'operations', p)).toMatchObject({ user: nevin._id, source: 'team_head' });
    expect(effectiveOwner({ user: boss._id, name: 'Vyshnav', source: 'holder' }, 'operations', p)).toMatchObject({ user: nevin._id });
    expect(holderName({ user: null, name: 'Admins', source: 'admins' })).toBe('Unassigned');
  });

  it('remind / due reach the holder chain, never an admin; head / admin levels never reach an admin', async () => {
    const p = await people([boss]); // nobody on the team at all
    for (const level of ['remind', 'due']) {
      expect(recipientsFor(level, { user: null, source: 'admins' }, 'operations', p)).toEqual([]);
      expect(recipientsFor(level, { user: boss._id, source: 'holder' }, 'operations', p)).toEqual([]);
    }
    expect(recipientsFor('head', { user: null, source: 'unassigned' }, 'operations', p)).toEqual([]);
    expect(recipientsFor('admin', { user: null, source: 'unassigned' }, 'operations', p)).toEqual([]);
    const p2 = await people([nevin, boss]);
    expect(recipientsFor('due', { user: null, source: 'admins' }, 'operations', p2)).toEqual([nevin]);
  });

  it('a step only an admin can do (an approval, team "admins") still escalates to the admins', async () => {
    const p = await people([nevin, boss]);
    for (const level of ['remind', 'due']) expect(recipientsFor(level, { user: null, source: 'unassigned' }, 'admins', p)).toEqual([]);
    expect(recipientsFor('head', { user: null, source: 'unassigned' }, 'admins', p)).toEqual([boss]);
    expect(recipientsFor('admin', { user: null, source: 'unassigned' }, 'admins', p)).toEqual([boss]);
    // An ordinary team's step: the admin level reaches nobody.
    expect(recipientsFor('admin', { user: null, source: 'unassigned' }, 'operations', p)).toEqual([]);
  });

  it('escalation wording names the holder, never "you"', () => {
    const row = { _id: oid(), subject: 'problem', refLabel: 'Problem AB12', stage: 'problem.open', itemName: 'Printer', dueAt: new Date('2026-11-20T04:30:00Z') };
    const now = new Date('2026-12-03T06:30:00Z');
    const named = buildAlert('admin', { ...row, ownerAtLate: { user: oid(), name: 'Aromal S', source: 'holder' } }, row.dueAt, [], now);
    expect(named.text).toMatch(/^Aromal S's step is 13d late/);
    expect(named.push.body).toContain('Holder: Aromal S.');
    const nobody = buildAlert('head', { ...row, ownerAtLate: { user: null, name: 'Admins', source: 'admins' } }, row.dueAt, [], now);
    expect(nobody.text).toMatch(/^An unassigned step is 13d late/);
    for (const a of [named, nobody]) expect(`${a.title} ${a.text} ${a.push.title} ${a.push.body}`).not.toMatch(/\byou(r)?\b/i);
  });

  it('the summary groups only staff, and an admin has no "mine" link or items', async () => {
    const ravi = staff('Ravi', 'operations');
    const p = await people([nevin, ravi, boss]);
    const items = [
      { key: 'a', heat: 'hot', owner: { id: String(nevin._id), source: 'team_head', team: 'operations' } },
      { key: 'b', heat: 'cool', owner: { id: null, source: 'unassigned', team: '' } },
      { key: 'c', heat: 'warm', owner: { id: null, source: 'admins', team: '' } },
      { key: 'd', heat: 'warm', owner: { id: String(boss._id), source: 'holder', team: '' } },
    ];
    const groups = groupByHolder(items, p);
    expect([...groups.keys()]).toEqual([String(nevin._id)]);
    expect(summaryHref('admin')).toBe('/admin/hot-soup');
    expect(summaryHref('admin')).not.toMatch(/view=mine/);
    expect(heldBy(items, boss)).toEqual([]);
    const teamItem = { key: 't', heat: 'cool', owner: { id: null, source: 'team', team: 'operations' } };
    expect(heldBy([teamItem], ravi)).toEqual([teamItem]);
  });
});
