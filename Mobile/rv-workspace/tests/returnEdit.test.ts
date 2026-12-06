import { createSupplyApi, type ReturnCase } from '../src/api/supply';
import type { Http } from '../src/api/http';
import { editPlan, initialEdit, isAllowedVideoLink } from '../src/lib/returnEdit';

const NO = { review: false, pickup: false, droppedAtStore: false, received: false, supplierCheck: false, inspect: false, refund: false, supplierClaims: false, supplierMoney: false };
const ret = (over: Partial<ReturnCase> = {}): ReturnCase => ({
  id: 'r1', ref: 'RT-1', orderId: 'o1', orderNumber: 'AB-1', customer: 'M', status: 'pending', stage: 'To check', destination: null, supplierName: null,
  pickupMode: null, pickupAttempts: 0, problemDescription: 'Does not fit', raisedBy: 'A', seller: 'A', customerContact: { name: 'M', phone: '' },
  lines: [
    { key: 'k1', orderItemId: 'i1', name: 'Seat covers', quantity: 2, unitPrice: 4200, reason: 'wrong_item', reasonLabel: 'Wrong item shipped', fault: { claimed: 'ours', confirmed: null, note: null } },
    { key: 'k2', orderItemId: 'i2', name: 'Mats', quantity: 1, unitPrice: 1800, reason: 'wrong_item', reasonLabel: 'Wrong item shipped', fault: { claimed: 'ours', confirmed: null, note: null } },
  ],
  evidence: { video: null, videoLink: 'https://youtu.be/old', proofOfPurchase: null, images: [{ url: 'a' }, { url: 'b' }] },
  files: [], destinationOptions: { suppliers: [] }, courier: null, pickup: null, inspection: null, rejectionReason: null,
  refundDetail: { pickupDeduction: 150 }, supplierClaims: [], repeatReturns: 0, timeline: [],
  can: { ...NO, edit: true, editReason: true, editRemoveLine: true }, editLock: null, updatedAt: '2026-12-01T05:00:00.000Z',
  ...over,
});

describe('editing a return', () => {
  test('nothing changed: nothing to save, and the body is only the version', () => {
    const r = ret();
    const p = editPlan(r, initialEdit(r));
    expect(p).toMatchObject({ anyChange: false, problem: 'Nothing has changed yet.' });
    expect(p.body).toEqual({ updatedAt: '2026-12-01T05:00:00.000Z' });
  });

  test('only what changed is sent, always with the updatedAt it was read with — and never a price or refund amount', () => {
    const r = ret();
    const e = initialEdit(r);
    e.description = '  Wrong size sent ';
    e.lines.k1 = { quantity: 1, reason: 'wrong_item', remove: false };
    e.lines.k2 = { quantity: 1, reason: 'wrong_item', remove: true };
    e.keep = [1];
    e.videoLink = ' https://drive.google.com/file/d/new ';
    const p = editPlan(r, e);
    expect(p.problem).toBe('');
    expect(p.removed).toEqual(['Mats']);
    expect(p.body).toEqual({
      updatedAt: '2026-12-01T05:00:00.000Z',
      description: 'Wrong size sent',
      lines: [{ key: 'k1', quantity: 1 }, { key: 'k2', remove: true }],
      evidence: { keepImages: [1], newImages: [], videoLink: 'https://drive.google.com/file/d/new' },
    });
    expect(JSON.stringify(p.body)).not.toMatch(/price|amount|refund/i);
  });

  test('a reason changed to the customer’s own needs the "unused" tick, which is then sent', () => {
    const r = ret();
    const e = initialEdit(r);
    e.lines.k1 = { ...e.lines.k1, reason: 'changed_mind' };
    expect(editPlan(r, e)).toMatchObject({ newCustomerReason: true, problem: expect.stringMatching(/unused/) });
    e.unused = true;
    const p = editPlan(r, e);
    expect(p.problem).toBe('');
    expect(p.body).toMatchObject({ lines: [{ key: 'k1', reason: 'changed_mind' }], unusedDeclared: true });
  });

  test('guards: one item must stay, quantity only down, one photo must stay, video link host, empty text, no version', () => {
    const r = ret();
    const all = initialEdit(r); all.lines.k1.remove = true; all.lines.k2.remove = true;
    expect(editPlan(r, all).problem).toMatch(/At least one item/);
    const up = initialEdit(r); up.lines.k1.quantity = 3;
    expect(editPlan(r, up).problem).toMatch(/only go down/);
    const noPhoto = initialEdit(r); noPhoto.keep = [];
    expect(editPlan(r, noPhoto).problem).toMatch(/Keep at least one/);
    const badLink = initialEdit(r); badLink.videoLink = 'https://evil.test/video';
    expect(editPlan(r, badLink).problem).toMatch(/Google Drive or YouTube/);
    const noText = initialEdit(r); noText.description = '  ';
    expect(editPlan(r, noText).problem).toMatch(/Describe the problem/);
    const old = ret({ updatedAt: undefined });
    expect(editPlan(old, initialEdit(old)).problem).toMatch(/read this return again/);
  });

  test('pickup cost: only when the server allows it, sent as typed with a reason; unchanged = not sent', () => {
    const closed = ret();
    const e0 = initialEdit(closed); e0.pickup = '0'; e0.pickupReason = 'waived';
    expect(editPlan(closed, e0).body.pickupCost).toBeUndefined();

    const r = ret({ can: { ...NO, edit: true, editPickupCost: true } });
    const e = initialEdit(r);
    expect(e.pickup).toBe('150');
    expect(editPlan(r, e).body.pickupCost).toBeUndefined();
    e.pickup = '0';
    expect(editPlan(r, e).problem).toBe('Say why the pickup cost is changing.');
    e.pickupReason = 'Our fault — waived';
    expect(editPlan(r, e)).toMatchObject({ problem: '', body: { pickupCost: { rupees: 0, reason: 'Our fault — waived' } } });
    e.pickup = '12.345';
    expect(editPlan(r, e).problem).toBe('Enter the pickup cost in rupees (0 for none).');
    e.pickup = '';
    expect(editPlan(r, e).problem).toBe('Enter the pickup cost in rupees (0 for none).');
  });

  test('video links: https Google Drive / YouTube only', () => {
    expect(isAllowedVideoLink('https://drive.google.com/file/d/x')).toBe(true);
    expect(isAllowedVideoLink('https://youtu.be/abc')).toBe(true);
    expect(isAllowedVideoLink('http://youtu.be/abc')).toBe(false);
    expect(isAllowedVideoLink('https://user:pw@youtu.be/abc')).toBe(false);
    expect(isAllowedVideoLink('https://youtu.be.evil.test/abc')).toBe(false);
    expect(isAllowedVideoLink('https://evil.test/?u=https://youtu.be/abc')).toBe(false);
  });

  test('the API sends PATCH /staff/returns/:id and returns the server’s return', async () => {
    const calls: { path: string; body: unknown }[] = [];
    const http = { patch: async (path: string, body: unknown) => { calls.push({ path, body }); return { return: ret({ ref: 'RT-NEW' }) }; } } as unknown as Http;
    const out = await createSupplyApi({ http }).editReturn('r 1', { updatedAt: 'u1', description: 'x' });
    expect(calls).toEqual([{ path: '/staff/returns/r%201', body: { updatedAt: 'u1', description: 'x' } }]);
    expect(out.ref).toBe('RT-NEW');
  });
});
