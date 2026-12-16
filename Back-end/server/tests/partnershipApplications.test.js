/**
 * POST /api/v1/partnership — garages / workshops / dealers applying to partner.
 *
 * What must hold:
 *  - a valid application becomes ONE `partner_application` lead on the GTM sheet,
 *    with the business details on the card and the whole application in history;
 *  - every field is validated on the server (the form's checks are convenience);
 *  - the same submission twice (double click, retried request) → one lead write;
 *  - the honeypot answers like success and stores nothing;
 *  - the limiter keys on the real client IP (cf-connecting-ip), never req.ip;
 *  - it stays CSRF-protected (not on the public exemption list).
 */

import { jest } from '@jest/globals';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const { default: request } = await import('supertest');
const { app, cronService, adaptiveThrottlingService } = await import('../app.js');
const dbHandler = await import('./db-handler.js');
const { default: Lead } = await import('../models/Lead.js');
const { partnershipRateLimit } = await import('../middleware/rate-limit/index.js');
const {
  validatePartnerApplication,
  __resetPartnerClaimsForTests,
} = await import('../services/partnerApplicationService.js');
const { default: leadSyncService } = await import('../services/leadSyncService.js');

const here = path.dirname(fileURLToPath(import.meta.url));
const URL = '/api/v1/partnership';
const XSRF = 'partner-test-xsrf-token';

jest.setTimeout(120000);
beforeAll(async () => { await dbHandler.connect(); });
afterEach(async () => {
  await dbHandler.clearDatabase();
  __resetPartnerClaimsForTests();
  jest.restoreAllMocks();
});
afterAll(async () => {
  await dbHandler.closeDatabase();
  if (cronService?.shutdown) cronService.shutdown();
  if (adaptiveThrottlingService?.shutdown) adaptiveThrottlingService.shutdown();
});

let seq = 0;
const valid = (over = {}) => {
  seq += 1;
  return {
    businessName: 'Speed Garage',
    businessType: 'garage',
    contactName: 'Anil Kumar',
    phone: '+91 98765 43210',
    email: 'Anil@SpeedGarage.test',
    city: 'Kochi',
    state: 'Kerala',
    gstin: '',
    yearsInBusiness: '6',
    interests: 'Suspension, lighting, Hilux accessories',
    message: 'We fit 40 cars a month.\nInterested in stocking lift kits.',
    submissionId: `sub-test-${seq}-abcdef`,
    website: '',
    ...over,
  };
};

const post = (body) =>
  request(app)
    .post(URL)
    .set('Cookie', `XSRF-TOKEN=${XSRF}`)
    .set('X-XSRF-TOKEN', XSRF)
    .send(body);

describe('a valid application', () => {
  it('201s and lands on the leads sheet as one partner_application lead', async () => {
    const res = await post(valid({ gstin: '27aapfu0939f1zv' }));
    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.duplicate).toBe(false);
    // Nothing from the record is echoed back to the browser.
    expect(res.body.data).toBeUndefined();

    const leads = await Lead.find({}).lean();
    expect(leads).toHaveLength(1);
    const [lead] = leads;
    expect(lead.email).toBe('anil@speedgarage.test');
    expect(lead.name).toBe('Anil Kumar');
    expect(lead.status).toBe('new');
    expect(lead.primarySource).toBe('partner_application');
    expect(lead.leadScore).toBeGreaterThan(0);

    const src = lead.sources.find((s) => s.type === 'partner_application');
    expect(src.snapshot).toMatchObject({
      businessName: 'Speed Garage',
      businessType: 'garage',
      city: 'Kochi',
      state: 'Kerala',
      gstin: '27AAPFU0939F1ZV',
      yearsInBusiness: 6,
      interests: 'Suspension, lighting, Hilux accessories',
    });

    // The whole application is readable in the lead's history, message included,
    // and logging it does NOT count as "we contacted them".
    const line = lead.activities.find((a) => a.meta?.partnerApplication);
    expect(line.type).toBe('status_change');
    expect(line.notes).toContain('Speed Garage (Garage)');
    expect(line.notes).toContain('GSTIN 27AAPFU0939F1ZV');
    expect(line.notes).toContain('Interested in stocking lift kits.');
    expect(lead.lastContactedAt).toBeNull();
  });

  it('a second application from the same business refreshes its lead instead of stacking a new one', async () => {
    await post(valid()).expect(201);
    await post(valid({ businessType: 'dealer', interests: 'Lighting only' })).expect(201);
    const leads = await Lead.find({}).lean();
    expect(leads).toHaveLength(1);
    const srcs = leads[0].sources.filter((s) => s.type === 'partner_application');
    expect(srcs).toHaveLength(1);
    expect(srcs[0].snapshot.businessType).toBe('dealer');
    expect(leads[0].activities.filter((a) => a.meta?.partnerApplication)).toHaveLength(2);
  });
});

describe('double submit', () => {
  it('the same submissionId twice writes once and says "duplicate" the second time', async () => {
    const body = valid();
    const first = await post(body);
    const second = await post(body);
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body).toMatchObject({ success: true, duplicate: true });
    const lead = await Lead.findOne({}).lean();
    expect(lead.activities.filter((a) => a.meta?.partnerApplication)).toHaveLength(1);
  });

  it('two simultaneous requests with one submissionId still write once', async () => {
    const body = valid();
    const results = await Promise.all([post(body), post(body), post(body)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    const leads = await Lead.find({}).lean();
    expect(leads).toHaveLength(1);
    expect(leads[0].activities.filter((a) => a.meta?.partnerApplication)).toHaveLength(1);
  });

  it('a failed save releases the claim, so the visitor\'s retry goes through', async () => {
    const body = valid();
    const spy = jest.spyOn(leadSyncService, 'upsertFromPartnerApplication')
      .mockRejectedValueOnce(new Error('db down'));
    const failed = await post(body);
    expect(failed.status).toBeGreaterThanOrEqual(500);
    expect(failed.body.success).not.toBe(true);
    spy.mockRestore();

    const retry = await post(body);
    expect(retry.status).toBe(201);
    expect(await Lead.countDocuments({})).toBe(1);
  });
});

describe('server-side validation', () => {
  it.each([
    ['businessName', { businessName: ' ' }],
    ['businessName', { businessName: 'x'.repeat(121) }],
    ['businessType', { businessType: 'bank' }],
    ['contactName', { contactName: '' }],
    ['phone', { phone: '12345' }],
    ['phone', { phone: '5876543210' }], // not a mobile series
    ['email', { email: 'not-an-email' }],
    ['city', { city: '' }],
    ['state', { state: '' }],
    ['gstin', { gstin: '27AAPFU0939F1ZX' }], // bad check digit
    ['yearsInBusiness', { yearsInBusiness: '' }],
    ['yearsInBusiness', { yearsInBusiness: '-1' }],
    ['yearsInBusiness', { yearsInBusiness: '2.5' }],
    ['yearsInBusiness', { yearsInBusiness: '101' }],
    ['interests', { interests: '' }],
    ['message', { message: 'x'.repeat(1001) }],
    ['submissionId', { submissionId: '' }],
    ['submissionId', { submissionId: 'bad id with spaces' }],
  ])('rejects a bad %s with 400 and writes nothing', async (field, over) => {
    const res = await post(valid(over));
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.errors[field]).toEqual(expect.any(String));
    expect(await Lead.countDocuments({})).toBe(0);
  });

  it('an empty body names every required field', async () => {
    const res = await post({});
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.errors).sort()).toEqual([
      'businessName', 'businessType', 'city', 'contactName', 'email', 'interests',
      'phone', 'state', 'submissionId', 'yearsInBusiness',
    ]);
  });

  it('GSTIN and message are optional; 0 years is allowed (a new business)', async () => {
    const res = await post(valid({ gstin: '', message: '', yearsInBusiness: 0 }));
    expect(res.status).toBe(201);
  });

  it('ignores fields it does not know (no mass-assignment onto the lead)', async () => {
    await post(valid({ status: 'won', leadScore: 100, assignedRep: '507f1f77bcf86cd799439011' })).expect(201);
    const lead = await Lead.findOne({}).lean();
    expect(lead.status).toBe('new');
    expect(lead.assignedRep).toBeNull();
  });

  it('normalises: phone to +91, GSTIN upper-cased, whitespace collapsed', () => {
    const r = validatePartnerApplication(valid({ phone: '098765 43210', gstin: '27 aapfu0939f1zv', businessName: '  Speed   Garage ' }));
    expect(r.ok).toBe(true);
    expect(r.value.phone).toBe('+919876543210');
    expect(r.value.gstin).toBe('27AAPFU0939F1ZV');
    expect(r.value.businessName).toBe('Speed Garage');
  });
});

describe('spam protection', () => {
  it('a filled honeypot looks like success and stores nothing', async () => {
    const res = await post(valid({ website: 'http://spam.example' }));
    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(await Lead.countDocuments({})).toBe(0);
  });

  it('stays CSRF-protected: no token, no lead', async () => {
    const res = await request(app).post(URL).send(valid());
    expect(res.status).toBe(403);
    expect(await Lead.countDocuments({})).toBe(0);
  });
});

describe('rate limit', () => {
  const EDGE = '172.68.10.1';
  const req = (ip) => ({ ip: EDGE, headers: { 'cf-connecting-ip': ip }, connection: { remoteAddress: EDGE } });

  it('keys on cf-connecting-ip: two visitors behind one Cloudflare edge get two buckets', () => {
    const a = partnershipRateLimit.keyGenerator(req('49.36.1.10'));
    const b = partnershipRateLimit.keyGenerator(req('106.51.2.20'));
    expect(a).not.toBe(b);
    expect(a).toContain('49.36.1.10');
    expect(a).not.toContain(EDGE);
  });

  it('is mounted in front of /partnership', () => {
    const src = fs.readFileSync(path.join(here, '../routes/index.js'), 'utf8');
    expect(src).toMatch(/apiRouter\.use\('\/partnership',\s*partnershipRateLimit,\s*partnershipRoutes\)/);
  });
});
