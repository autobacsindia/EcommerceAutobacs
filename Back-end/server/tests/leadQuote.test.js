/**
 * A quotation made from a lead (services/leadQuoteService.js), against a real
 * in-memory Mongo.
 *
 * What must hold:
 *   - prefill reads name / phone / e-mail / city / vehicle from either kind of lead,
 *     and NEVER a price or a line
 *   - a lead with nothing but a name still prefills, and says what is missing
 *   - only the seller following up, or the GTM head, may quote a lead — checked on
 *     prefill AND on save, so a hand-made request cannot link someone else's lead
 *   - the link shows on both sides: "From lead" on the quotation, the quotation
 *     (status + ₹ total) on the lead, and a "Quotation made" line in its history
 *   - an edit keeps the link; a quotation with no lead is exactly as before
 */
import { jest } from '@jest/globals';

const mockQueue = { add: () => Promise.resolve({}) };
jest.unstable_mockModule('../queue/queues.js', () => ({
  getNotificationsQueue: () => mockQueue,
  getOrderQueue: () => mockQueue,
  getSearchSyncQueue: () => mockQueue,
  enqueueNotification: () => {},
  closeQueues: () => Promise.resolve(),
}));

const { default: User } = await import('../models/User.js');
const { default: Lead } = await import('../models/Lead.js');
const { default: MetaLead } = await import('../models/MetaLead.js');
const { default: SalesRep } = await import('../models/SalesRep.js');
const { default: SalesQuotation } = await import('../models/SalesQuotation.js');
const quotes = await import('../services/salesQuotationService.js');
const leadQuote = await import('../services/leadQuoteService.js');
const { getTeamLead } = await import('../services/teamLeadService.js');
const { getMetaLead } = await import('../services/metaLeadService.js');

const req = { headers: {}, ip: '127.0.0.1', connection: {}, get: () => '' };
let n = 0;
const makeStaff = (team, { isHead = false, name, subRole } = {}) => {
  n += 1;
  return User.create({
    name: name || `${team} ${n}`, email: `lq-${team}${n}@autobacs.test`, phone: '9000000001',
    passwordHash: 'x', role: 'staff', staff: { team, isHead, active: true, ...(subRole ? { subRole } : {}) },
  });
};
const makeAdmin = () => { n += 1; return User.create({ name: `Admin ${n}`, email: `lq-admin${n}@autobacs.test`, passwordHash: 'x', role: 'admin' }); };

/** A website / GTM lead, followed up by `owner` (a User) when given. */
async function makeLead(owner, over = {}) {
  n += 1;
  let rep = null;
  // One SalesRep per login, as salesRepRepository.findOrCreateForUser keeps it.
  if (owner) rep = await SalesRep.findOneAndUpdate({ user: owner._id }, { $setOnInsert: { name: owner.name, user: owner._id } }, { upsert: true, returnDocument: 'after' });
  return Lead.create({
    name: 'Ravi Menon', phone: '+91 98470 12345', email: 'Ravi@Example.com', identityKey: `phone:lq${n}`,
    primarySource: 'consultation',
    sources: [
      { type: 'cart_abandoned', snapshot: { itemCount: 1, items: [{ name: 'Android stereo' }] } },
      { type: 'consultation', snapshot: { makeModel: 'Hyundai Creta 2022', city: 'Kochi' } },
    ],
    assignedRep: rep?._id ?? null,
    ...over,
  });
}

/** A Meta lead row, followed up by `owner` when given. */
function makeMeta(owner, over = {}) {
  n += 1;
  return MetaLead.create({
    sheetKey: `lq-meta-${n}`, tab: 'Seat covers', sortAt: new Date(),
    name: 'Anjali', phone: 'p:+919995551234', email: '', product: 'Seat covers — leather',
    fields: [{ label: 'Which city are you in?', value: 'Thrissur' }, { label: 'Your car model', value: 'Maruti Baleno' }],
    followingUpBy: owner?._id ?? null, followingUpName: owner?.name ?? '',
    ...over,
  });
}

const ADDRESS = { houseNumber: '12', addressLine1: 'MG Road', city: 'Kochi', state: 'Kerala', postalCode: '682016' };
const quoteInput = (extra = {}) => ({
  customer: { name: 'Ravi Menon', phone: '9847012345' },
  shippingAddress: ADDRESS,
  items: [{ custom: true, name: 'Fitting', quantity: 1, price: 1500 }],
  ...extra,
});

describe('prefill from each kind of lead', () => {
  it('a website lead: name, mobile, e-mail, city and vehicle from its signals — no price, no lines', async () => {
    const seller = await makeStaff('sales');
    const lead = await makeLead(seller);
    const out = await leadQuote.quotePrefill(seller, 'lead', String(lead._id));
    expect(out.lead).toEqual({ kind: 'lead', id: String(lead._id), name: 'Ravi Menon' });
    expect(out.prefill).toEqual({
      customer: { name: 'Ravi Menon', phone: '9847012345', email: 'ravi@example.com' },
      city: 'Kochi',
      vehicle: 'Hyundai Creta 2022',
      notes: 'Vehicle: Hyundai Creta 2022\nAsked about: Android stereo',
      missing: [],
    });
    // The prefill has no money anywhere in it.
    expect(JSON.stringify(out)).not.toMatch(/price|amount|total|items/i);
  });

  it('a Meta lead: city and car from the form questions, the product as a note', async () => {
    const seller = await makeStaff('sales');
    const meta = await makeMeta(seller);
    const out = await leadQuote.quotePrefill(seller, 'meta', String(meta._id));
    expect(out.lead).toEqual({ kind: 'meta', id: String(meta._id), name: 'Anjali' });
    expect(out.prefill).toEqual({
      customer: { name: 'Anjali', phone: '9995551234', email: '' },
      city: 'Thrissur',
      vehicle: 'Maruti Baleno',
      notes: 'Vehicle: Maruti Baleno\nAsked about: Seat covers — leather',
      missing: [],
    });
  });

  it('a lead with missing fields still prefills, and says what to ask', async () => {
    const seller = await makeStaff('sales');
    const bare = await makeLead(seller, { name: '', phone: '12345', email: null, sources: [] });
    const out = await leadQuote.quotePrefill(seller, 'lead', String(bare._id));
    expect(out.lead.name).toBe('Customer');
    expect(out.prefill).toEqual({ customer: { name: '', phone: '', email: '' }, city: '', vehicle: '', notes: '', missing: ['name', 'phone', 'city'] });

    const meta = await makeMeta(seller, { phone: '', fields: [], product: '' });
    expect((await leadQuote.quotePrefill(seller, 'meta', String(meta._id))).prefill.missing).toEqual(['phone', 'city']);
  });

  it('an unknown lead, kind or id is a 404', async () => {
    const seller = await makeStaff('sales');
    await expect(leadQuote.quotePrefill(seller, 'lead', '64b000000000000000000000')).rejects.toMatchObject({ statusCode: 404 });
    await expect(leadQuote.quotePrefill(seller, 'other', '64b000000000000000000000')).rejects.toMatchObject({ statusCode: 404 });
    await expect(leadQuote.quotePrefill(seller, 'meta', 'nope')).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe('who may quote a lead', () => {
  it("a seller cannot prefill or save a quotation on another seller's lead (either kind)", async () => {
    const owner = await makeStaff('sales', { name: 'Owner' });
    const other = await makeStaff('sales', { subRole: 'executive' });
    const lead = await makeLead(owner);
    const meta = await makeMeta(owner);
    for (const [kind, id] of [['lead', lead._id], ['meta', meta._id]]) {
      await expect(leadQuote.quotePrefill(other, kind, String(id))).rejects.toMatchObject({ statusCode: 403 });
      await expect(quotes.createQuotation(other, quoteInput({ lead: { kind, id: String(id) } }), req)).rejects.toMatchObject({ statusCode: 403 });
    }
    // Refused before anything was written.
    expect(await SalesQuotation.countDocuments({})).toBe(0);
  });

  it('nobody following up yet → take the lead first', async () => {
    const seller = await makeStaff('sales');
    const free = await makeLead(null);
    await expect(leadQuote.quotePrefill(seller, 'lead', String(free._id))).rejects.toThrow(/Take this lead first/);
  });

  it('the GTM head may quote any lead, followed up or not', async () => {
    const owner = await makeStaff('sales');
    const head = await makeStaff('sales', { isHead: true });
    const lead = await makeLead(owner);
    const free = await makeMeta(null);
    await expect(leadQuote.quotePrefill(head, 'lead', String(lead._id))).resolves.toBeTruthy();
    const q = await quotes.createQuotation(head, quoteInput({ lead: { kind: 'meta', id: String(free._id) } }), req);
    expect(q.lead).toEqual({ kind: 'meta', id: String(free._id), name: 'Anjali' });
  });

  it('the rule: admin and head skip the owner check, but every quoter must be a GTM seller', () => {
    const id = (s) => ({ _id: s });
    const seller = { ...id('a'), role: 'staff', staff: { team: 'sales', active: true, subRole: 'lead' } };
    const support = { ...id('b'), role: 'staff', staff: { team: 'sales', active: true, subRole: 'support' } };
    const head = { ...id('c'), role: 'staff', staff: { team: 'sales', active: true, isHead: true } };
    expect(() => leadQuote.assertMayQuoteLead(seller, 'a')).not.toThrow();
    expect(() => leadQuote.assertMayQuoteLead(seller, 'z')).toThrow(/Someone else/);
    expect(() => leadQuote.assertMayQuoteLead(head, 'z')).not.toThrow();
    expect(() => leadQuote.assertMayQuoteLead(head, null)).not.toThrow();
    // Support follows up on leads but cannot make quotations anywhere.
    expect(() => leadQuote.assertMayQuoteLead(support, 'b')).toThrow(/Only GTM sellers/);
  });

  it('an admin login (no GTM role) cannot make quotations, here as everywhere', async () => {
    const admin = await makeAdmin();
    const lead = await makeLead(null);
    await expect(leadQuote.quotePrefill(admin, 'lead', String(lead._id))).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe('the link shows on both sides', () => {
  it('website lead: "From lead" on the quotation, the quotation and a history line on the lead', async () => {
    const seller = await makeStaff('sales', { name: 'Asha' });
    const lead = await makeLead(seller);
    const q = await quotes.createQuotation(seller, quoteInput({ lead: { kind: 'lead', id: String(lead._id) } }), req);

    expect(q.lead).toEqual({ kind: 'lead', id: String(lead._id), name: 'Ravi Menon' });
    expect((await quotes.getQuotation(seller, q.id)).lead).toEqual(q.lead);

    const list = await leadQuote.quotesForLead(seller, 'lead', String(lead._id), { mayRead: quotes.mayRead });
    expect(list.quotations).toEqual([expect.objectContaining({ id: q.id, number: q.number, status: 'open', totalAmount: 1500, salesPerson: 'Asha' })]);

    const { lead: shown } = await getTeamLead(seller, String(lead._id));
    expect(shown.history[0]).toMatchObject({ type: 'quotation', label: 'Quotation made', notes: `Quotation ${q.number} made · ₹1,500` });
  });

  it('Meta lead: the same, through the follow-up log', async () => {
    const seller = await makeStaff('sales', { name: 'Biju' });
    const meta = await makeMeta(seller);
    const q = await quotes.createQuotation(seller, quoteInput({ lead: { kind: 'meta', id: String(meta._id) } }), req);
    const list = await leadQuote.quotesForLead(seller, 'meta', String(meta._id), { mayRead: quotes.mayRead });
    expect(list.quotations.map((x) => [x.id, x.totalAmount])).toEqual([[q.id, 1500]]);
    const { lead: shown } = await getMetaLead(seller, String(meta._id));
    expect(shown.history[0]).toMatchObject({ type: 'quotation', label: 'Quotation made', who: 'Biju' });
    // Not a follow-up: the deadline and the sheet's follow-up note are untouched.
    expect(shown.followUpStatus).toBeNull();
  });

  it("the lead lists only quotations the viewer may open, newest first, and an edit keeps the link", async () => {
    const owner = await makeStaff('sales');
    const head = await makeStaff('sales', { isHead: true });
    const other = await makeStaff('sales');
    const lead = await makeLead(owner);
    const q1 = await quotes.createQuotation(owner, quoteInput({ lead: { kind: 'lead', id: String(lead._id) } }), req);
    const q2 = await quotes.createQuotation(head, quoteInput({ lead: { kind: 'lead', id: String(lead._id) } }), req);

    const ofOwner = await leadQuote.quotesForLead(owner, 'lead', String(lead._id), { mayRead: quotes.mayRead });
    expect(ofOwner.quotations.map((x) => x.id)).toEqual([q1.id]);
    const ofHead = await leadQuote.quotesForLead(head, 'lead', String(lead._id), { mayRead: quotes.mayRead });
    expect(ofHead.quotations.map((x) => x.id)).toEqual([q2.id, q1.id]);
    expect((await leadQuote.quotesForLead(other, 'lead', String(lead._id), { mayRead: quotes.mayRead })).quotations).toEqual([]);

    // The edit body may not even name a lead: the link stays.
    const edited = await quotes.updateQuotation(owner, q1.id, quoteInput({ items: [{ custom: true, name: 'Fitting', quantity: 2, price: 1500 }] }), req);
    expect(edited.lead).toEqual(q1.lead);
    // …and a body naming another lead cannot move it.
    const otherLead = await makeLead(owner);
    const moved = await quotes.updateQuotation(owner, q1.id, quoteInput({ lead: { kind: 'lead', id: String(otherLead._id) } }), req);
    expect(moved.lead.id).toBe(String(lead._id));
  });

  it('someone outside GTM cannot read a lead\'s quotations', async () => {
    const ops = await makeStaff('operations');
    const lead = await makeLead(null);
    await expect(leadQuote.quotesForLead(ops, 'lead', String(lead._id), { mayRead: quotes.mayRead })).rejects.toMatchObject({ statusCode: 403 });
  });
});

describe('quotations with no lead still work', () => {
  it('no lead in the body → no link, no lead touched', async () => {
    const seller = await makeStaff('sales');
    const lead = await makeLead(seller);
    const q = await quotes.createQuotation(seller, quoteInput(), req);
    expect(q.lead).toBeNull();
    expect((await SalesQuotation.findById(q.id).lean()).lead).toBeUndefined();
    expect((await Lead.findById(lead._id).lean()).activities).toHaveLength(0);
    const nulled = await quotes.createQuotation(seller, quoteInput({ lead: null }), req);
    expect(nulled.lead).toBeNull();
  });

  it('a history write that fails does not fail the saved quotation', async () => {
    const seller = await makeStaff('sales');
    const lead = await makeLead(seller);
    const spy = jest.spyOn(Lead, 'updateOne').mockRejectedValueOnce(new Error('boom'));
    const err = jest.spyOn(console, 'error').mockImplementation(() => {});
    const q = await quotes.createQuotation(seller, quoteInput({ lead: { kind: 'lead', id: String(lead._id) } }), req);
    expect(q.lead.id).toBe(String(lead._id));
    expect(err).toHaveBeenCalled();
    spy.mockRestore();
    err.mockRestore();
  });
});

describe('prefillOf (pure)', () => {
  it('prefers the strongest signal, keeps at most five product names, and ignores a landline', () => {
    const out = leadQuote.prefillOf('lead', {
      name: ' Sam ', phone: '0484 2345678', primarySource: 'order_cancelled',
      sources: [
        { type: 'consultation', snapshot: { city: 'Kochi', makeModel: 'Old car' } },
        { type: 'order_cancelled', snapshot: { city: 'Kottayam', items: ['A', 'B', 'C', 'D', 'E', 'F'].map((x) => ({ name: x })) } },
      ],
    });
    expect(out.customer).toEqual({ name: 'Sam', phone: '', email: '' });
    expect(out.city).toBe('Kottayam');
    expect(out.vehicle).toBe('Old car');
    expect(out.notes).toBe('Vehicle: Old car\nAsked about: A, B, C, D, E');
    expect(out.missing).toEqual(['phone']);
  });
});
