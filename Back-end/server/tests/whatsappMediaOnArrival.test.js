/**
 * Owner 2026-12-17: a customer's photo / voice note is copied into our storage when it
 * arrives, so it is not lost when Waplify's link expires before anyone opens it.
 */
import { jest } from '@jest/globals';

const stored = [];
const storageMock = {
  resourceTypeFor: () => 'image',
  putPrivateAsset: jest.fn(async ({ buffer, folder, basename, contentType }) => {
    stored.push({ bytes: buffer.length, contentType });
    return { publicId: `${folder}/${basename}`, provider: 'r2', bytes: buffer.length, resourceType: 'image', url: '' };
  }),
  deletePrivateAsset: async () => true,
  readPrivateAsset: async () => Buffer.from('stored'),
};
jest.unstable_mockModule('../services/storage/privateUploads.js', () => ({ ...storageMock, default: storageMock }));

await import('../app.js');
const { default: WhatsAppConversation } = await import('../models/WhatsAppConversation.js');
const { default: conversations } = await import('../repositories/whatsappConversationRepository.js');
const { keepInboundCopy } = await import('../services/rexa/chatMediaService.js');

jest.setTimeout(60000);
const PHONE = '+919876543210';
const LINK = 'https://media.waplify.example.com/abc.jpg';

const okFetch = jest.fn();
const OK = async () => ({
  ok: true,
  status: 200,
  headers: { get: (h) => (h === 'content-type' ? 'image/jpeg' : null) },
  arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer,
});

beforeEach(async () => {
  await WhatsAppConversation.deleteMany({});
  stored.length = 0;
  jest.clearAllMocks();
  okFetch.mockImplementation(OK);
  storageMock.putPrivateAsset.mockImplementation(async ({ buffer, folder, basename, contentType }) => {
    stored.push({ bytes: buffer.length, contentType });
    return { publicId: `${folder}/${basename}`, provider: 'r2', bytes: buffer.length, resourceType: 'image', url: '' };
  });
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => { console.warn.mockRestore(); console.log.mockRestore(); });

const photo = (waId = 'wamid.p1', url = LINK) => conversations.recordInbound(PHONE, { waId, text: '', type: 'image', media: { url, mime: 'image/jpeg' } });
const media = async (waId = 'wamid.p1') => (await conversations.findMessageByWaId(PHONE, waId)).media;

it('copies the photo into our storage and points the message at the copy', async () => {
  await photo();
  const res = await keepInboundCopy(PHONE, 'wamid.p1', { fetchImpl: okFetch });
  expect(res).toBe('copied');
  expect(stored).toEqual([{ bytes: 4, contentType: 'image/jpeg' }]);
  expect(await media()).toMatchObject({ url: LINK, provider: 'r2', publicId: expect.stringMatching(/in-/), mime: 'image/jpeg' });
});

it('a retried job does not copy twice', async () => {
  await photo();
  await keepInboundCopy(PHONE, 'wamid.p1', { fetchImpl: okFetch });
  expect(await keepInboundCopy(PHONE, 'wamid.p1', { fetchImpl: okFetch })).toBe('already');
  expect(okFetch).toHaveBeenCalledTimes(1);
});

it('a link that fails: no throw, nothing stored, the message keeps its link', async () => {
  await photo();
  const gone = jest.fn(async () => ({ ok: false, status: 410, headers: { get: () => null } }));
  expect(await keepInboundCopy(PHONE, 'wamid.p1', { fetchImpl: gone })).toBe('failed');
  expect(stored).toHaveLength(0);
  expect((await media()).publicId).toBeUndefined();
});

it('an unsafe link (an IP address) is never fetched', async () => {
  await photo('wamid.p2', 'https://10.0.0.5/x.jpg');
  expect(await keepInboundCopy(PHONE, 'wamid.p2', { fetchImpl: okFetch })).toBe('failed');
  expect(okFetch).not.toHaveBeenCalled();
});

it('a text message, or an unknown id: nothing to do', async () => {
  await conversations.recordInbound(PHONE, { waId: 'wamid.t', text: 'hi' });
  expect(await keepInboundCopy(PHONE, 'wamid.t', { fetchImpl: okFetch })).toBe('none');
  expect(await keepInboundCopy(PHONE, 'wamid.nope', { fetchImpl: okFetch })).toBe('none');
  expect(okFetch).not.toHaveBeenCalled();
});
