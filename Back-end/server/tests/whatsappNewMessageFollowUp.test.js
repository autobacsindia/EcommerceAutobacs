/**
 * Owner 2026-12-17: the Waplify webhook answers at once. The lead, the chat owner and
 * Sprocket's welcome run in a queued job, one per message id, so a slow Waplify API can
 * no longer make Waplify time out, retry, and skip them as a "duplicate".
 */
import { jest } from '@jest/globals';

const add = jest.fn();
jest.unstable_mockModule('../queue/queues.js', () => ({ getNotificationsQueue: () => ({ add }) }));
const syncEnquiryLead = jest.fn(async () => 'created');
const assignOwnerIfNone = jest.fn(async () => 'assigned');
const scheduleFirstReply = jest.fn(async () => 'off');
jest.unstable_mockModule('../services/rexa/enquiryLeadService.js', () => ({ syncEnquiryLead, default: { syncEnquiryLead } }));
jest.unstable_mockModule('../services/rexa/chatOwnerService.js', () => ({ assignOwnerIfNone, default: { assignOwnerIfNone } }));
jest.unstable_mockModule('../services/rexa/firstReplyService.js', () => ({ scheduleFirstReply, default: { scheduleFirstReply } }));
const keepInboundCopy = jest.fn(async () => 'copied');
jest.unstable_mockModule('../services/rexa/chatMediaService.js', () => ({ keepInboundCopy, default: { keepInboundCopy } }));

const { followUpNewMessage, processNewMessage, NEW_MESSAGE_JOB } = await import('../services/rexa/newMessageFollowUp.js');

const ENV = { ...process.env };
const msg = { contact_phone: '919876543210', contact_name: 'Ravi', message_id: 'wamid.ABC/12+=', content: 'Price of Thar mats?' };

beforeEach(() => {
  jest.clearAllMocks();
  add.mockResolvedValue({ id: 'job' });
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { process.env = { ...ENV }; jest.restoreAllMocks(); });

it('with a queue: one job per message id, nothing slow runs in the webhook, no message text queued', async () => {
  process.env.QUEUE_REDIS_URL = 'redis://test';
  expect(await followUpNewMessage(msg)).toBe('queued');
  expect(add).toHaveBeenCalledTimes(1);
  const [name, data, opts] = add.mock.calls[0];
  expect(name).toBe(NEW_MESSAGE_JOB);
  expect(data).toEqual({ contact_phone: '919876543210', contact_name: 'Ravi', message_id: 'wamid.ABC/12+=', has_media: false });
  expect(opts.jobId).toBe('wa-new|wamid.ABC_12_=');
  expect(opts.attempts).toBe(3);
  expect(syncEnquiryLead).not.toHaveBeenCalled();
  expect(assignOwnerIfNone).not.toHaveBeenCalled();
});

it('the queue is down: it runs inline instead (slower, never skipped)', async () => {
  process.env.QUEUE_REDIS_URL = 'redis://test';
  add.mockRejectedValue(new Error('ECONNREFUSED'));
  expect(await followUpNewMessage(msg)).toBe('inline');
  expect(syncEnquiryLead).toHaveBeenCalledTimes(1);
  expect(assignOwnerIfNone).toHaveBeenCalledWith('919876543210');
  expect(scheduleFirstReply).toHaveBeenCalledWith('919876543210');
});

it('no queue configured (dev/tests): inline, as before', async () => {
  delete process.env.REDIS_URL;
  delete process.env.QUEUE_REDIS_URL;
  expect(await followUpNewMessage(msg)).toBe('inline');
  expect(add).not.toHaveBeenCalled();
  expect(syncEnquiryLead).toHaveBeenCalledTimes(1);
});

it('the job runs the steps in order: lead first, so its owner gets the chat', async () => {
  const order = [];
  syncEnquiryLead.mockImplementation(async () => { order.push('lead'); return 'created'; });
  assignOwnerIfNone.mockImplementation(async () => { order.push('owner'); return 'assigned'; });
  scheduleFirstReply.mockImplementation(async () => { order.push('welcome'); return 'off'; });
  expect(await processNewMessage({ contact_phone: '919876543210', contact_name: 'Ravi' }))
    .toEqual({ lead: 'created', owner: 'assigned', firstReply: 'off', media: 'none' });
  expect(order).toEqual(['lead', 'owner', 'welcome']);
  expect(syncEnquiryLead).toHaveBeenCalledWith({ contact_phone: '919876543210', contact_name: 'Ravi' });
});

it('a photo: the job copies it into our storage after the other steps', async () => {
  keepInboundCopy.mockImplementation(async () => 'copied');
  expect(await processNewMessage({ contact_phone: '919876543210', message_id: 'wamid.p', has_media: true }))
    .toMatchObject({ media: 'copied' });
  expect(keepInboundCopy).toHaveBeenCalledWith('919876543210', 'wamid.p');
  expect(await processNewMessage({ contact_phone: '919876543210', message_id: 'wamid.t', has_media: false }))
    .toMatchObject({ media: 'none' });
  expect(keepInboundCopy).toHaveBeenCalledTimes(1);
});

it('inline (no queue): the copy is started, never awaited by the webhook', async () => {
  delete process.env.REDIS_URL;
  delete process.env.QUEUE_REDIS_URL;
  keepInboundCopy.mockImplementation(() => new Promise(() => {})); // a huge video, never finishes
  expect(await followUpNewMessage({ ...msg, media_url: 'https://x.example.com/v.mp4' })).toBe('inline');
  expect(keepInboundCopy).toHaveBeenCalledWith('919876543210', 'wamid.ABC/12+=');
});
