/**
 * A new partner application tells sales: one queued job → an email to the sales
 * inbox and a line in #sales. Same shape as a consultation request.
 *
 * What must hold:
 *  - a saved application queues exactly one alert, with ids only (no applicant data in Redis);
 *  - a duplicate submission, or a failed save, queues nothing;
 *  - a queue failure never fails the visitor's application;
 *  - the email goes to the sales inbox, carries the business, phone and full
 *    application (message included), and replies go to the applicant;
 *  - the #sales post is keyed per submission, so a job retry posts once;
 *  - a lead that is gone → no email, no post (no crash).
 * Email and chat are mocked: nothing is sent anywhere.
 */

import { jest } from '@jest/globals';

const mockSendEmail = jest.fn();
const mockPostSystemMessage = jest.fn();

jest.unstable_mockModule('../services/emailHandler.js', () => ({
  default: { sendEmail: mockSendEmail },
}));
jest.unstable_mockModule('../services/chatService.js', () => ({
  postSystemMessage: mockPostSystemMessage,
}));

const dbHandler = await import('./db-handler.js');
const {
  validatePartnerApplication,
  submitPartnerApplication,
  loadPartnerApplication,
  PARTNER_ALERT_JOB,
  __resetPartnerClaimsForTests,
} = await import('../services/partnerApplicationService.js');
const { default: leadSyncService } = await import('../services/leadSyncService.js');
const { emailAdminPartnerApplicationAlert } = await import('../services/adminNotificationService.js');
const { hasChatUpdate, postBusinessUpdate } = await import('../services/chatBusinessUpdates.js');

jest.setTimeout(120000);
beforeAll(async () => { await dbHandler.connect(); });
beforeEach(() => {
  mockSendEmail.mockReset().mockResolvedValue({ success: true });
  mockPostSystemMessage.mockReset().mockResolvedValue({ ok: true });
  delete process.env.CONSULTATION_NOTIFICATION_EMAILS;
  process.env.FRONTEND_URL = 'https://autobacsindia.com';
});
afterEach(async () => {
  await dbHandler.clearDatabase();
  __resetPartnerClaimsForTests();
  jest.restoreAllMocks();
});
afterAll(async () => { await dbHandler.closeDatabase(); });

let seq = 0;
const application = (over = {}) => {
  seq += 1;
  const r = validatePartnerApplication({
    businessName: 'Speed Garage',
    businessType: 'garage',
    contactName: 'Anil Kumar',
    phone: '98765 43210',
    email: 'anil@speedgarage.test',
    city: 'Kochi',
    state: 'Kerala',
    gstin: '',
    yearsInBusiness: '6',
    interests: 'Suspension, lighting',
    message: 'We fit 40 cars a month.',
    submissionId: `alert-test-${seq}-abcdef`,
    website: '',
    ...over,
  });
  if (!r.ok || r.spam) throw new Error('fixture is not a valid application');
  return r.value;
};

describe('queuing the alert', () => {
  it('a saved application queues one alert with ids only', async () => {
    const notify = jest.fn();
    const value = application();
    expect(await submitPartnerApplication(value, { notify })).toEqual({ status: 'created' });

    expect(notify).toHaveBeenCalledTimes(1);
    const [job, data] = notify.mock.calls[0];
    expect(job).toBe(PARTNER_ALERT_JOB);
    expect(Object.keys(data).sort()).toEqual(['leadId', 'submissionId']);
    expect(data.submissionId).toBe(value.submissionId);
    expect(data.leadId).toMatch(/^[a-f0-9]{24}$/);
  });

  it('the same submission twice queues one alert', async () => {
    const notify = jest.fn();
    const value = application();
    await submitPartnerApplication(value, { notify });
    expect(await submitPartnerApplication(value, { notify })).toEqual({ status: 'duplicate' });
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('a failed save queues nothing', async () => {
    const notify = jest.fn();
    jest.spyOn(leadSyncService, 'upsertFromPartnerApplication').mockRejectedValueOnce(new Error('db down'));
    await expect(submitPartnerApplication(application(), { notify })).rejects.toThrow('db down');
    expect(notify).not.toHaveBeenCalled();
  });

  it('a queue failure does not fail the application', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const notify = jest.fn(() => { throw new Error('redis gone'); });
    expect(await submitPartnerApplication(application(), { notify })).toEqual({ status: 'created' });
  });

  it('the alert job has a worker handler and a #sales chat line', () => {
    expect(hasChatUpdate(PARTNER_ALERT_JOB)).toBe(true);
  });
});

/** Save an application and return the job data it queued. */
const saved = async (over) => {
  const notify = jest.fn();
  await submitPartnerApplication(application(over), { notify });
  return notify.mock.calls[0][1];
};

describe('reading it back', () => {
  it('returns the business details and the full application text', async () => {
    const ids = await saved();
    const app = await loadPartnerApplication(ids);
    expect(app).toMatchObject({
      leadId: ids.leadId,
      name: 'Anil Kumar',
      phone: '+919876543210',
      businessName: 'Speed Garage',
      businessTypeLabel: 'Garage',
      city: 'Kochi',
      gstin: null,
      yearsInBusiness: 6,
    });
    expect(app.summary).toMatch(/We fit 40 cars a month/);
  });

  it('a missing lead → null', async () => {
    expect(await loadPartnerApplication({ leadId: '64b000000000000000000000', submissionId: 'x' })).toBeNull();
    expect(await loadPartnerApplication({})).toBeNull();
  });
});

describe('the email', () => {
  it('goes to the sales inbox with the business, phone, message and a reply-to the applicant', async () => {
    const ids = await saved();
    expect(await emailAdminPartnerApplicationAlert(ids)).toEqual({ status: 'sent' });

    expect(mockSendEmail).toHaveBeenCalledTimes(1);
    const msg = mockSendEmail.mock.calls[0][0];
    expect(msg.to).toBe('sales@autobacsindia.com');
    expect(msg.replyTo).toBe('anil@speedgarage.test');
    expect(msg.subject).toBe('New partner application — Speed Garage (Garage), Kochi');
    expect(msg.text).toMatch(/Phone: \+919876543210/);
    expect(msg.text).toMatch(/GSTIN: Not given/);
    expect(msg.text).toMatch(/We fit 40 cars a month/);
    expect(msg.text).toMatch(/https:\/\/autobacsindia\.com\/team\/leads/);
    expect(msg.html).toMatch(/wa\.me\/919876543210/);
  });

  it('honours CONSULTATION_NOTIFICATION_EMAILS, like consultation requests', async () => {
    process.env.CONSULTATION_NOTIFICATION_EMAILS = 'gtm@autobacsindia.com, sales@autobacsindia.com';
    await emailAdminPartnerApplicationAlert(await saved());
    expect(mockSendEmail.mock.calls.map(([m]) => m.to)).toEqual(['gtm@autobacsindia.com', 'sales@autobacsindia.com']);
  });

  it('escapes what the applicant typed', async () => {
    await emailAdminPartnerApplicationAlert(await saved({ businessName: 'Bad <script>x</script> Motors' }));
    expect(mockSendEmail.mock.calls[0][0].html).not.toMatch(/<script>/);
  });

  it('a provider failure throws, so the queue retries it', async () => {
    mockSendEmail.mockResolvedValue({ success: false, error: 'provider down' });
    await expect(emailAdminPartnerApplicationAlert(await saved())).rejects.toThrow(/partner application/);
  });

  it('a lead that is gone sends nothing', async () => {
    expect(await emailAdminPartnerApplicationAlert({ leadId: '64b000000000000000000000' })).toEqual({ status: 'not-found' });
    expect(mockSendEmail).not.toHaveBeenCalled();
  });
});

describe('the #sales chat line', () => {
  it('posts once in #sales, keyed by the submission, naming the business and who to call', async () => {
    const ids = await saved();
    await postBusinessUpdate(PARTNER_ALERT_JOB, ids, { jobId: '7' });

    expect(mockPostSystemMessage).toHaveBeenCalledTimes(1);
    const [space, text, opts] = mockPostSystemMessage.mock.calls[0];
    expect(space).toBe('team:sales');
    expect(opts.key).toBe(`partner-app-${ids.submissionId}`);
    expect(text).toMatch(/Speed Garage \(Garage\) · Kochi/);
    expect(text).toMatch(/Anil Kumar \+919876543210/);
    expect(text).toMatch(/GTM: please call them/);
  });

  it('a lead that is gone posts nothing', async () => {
    await postBusinessUpdate(PARTNER_ALERT_JOB, { leadId: '64b000000000000000000000', submissionId: 'x' });
    expect(mockPostSystemMessage).not.toHaveBeenCalled();
  });
});
