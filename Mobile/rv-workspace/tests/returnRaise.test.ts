import {
  EMPTY_RAISE, evidenceContentType, evidenceProblem, evidenceSlot, raiseBody, raiseProblem, reasonState, type RaiseDraft, type RaiseOptions,
} from '../src/lib/returnRaise';
import { editPlan, initialEdit } from '../src/lib/returnEdit';
import { refFromUpload, uploadRequest, type ReturnCredentials } from '../src/files/returnUpload';
import { createSupplyApi } from '../src/api/supply';
import type { ReturnCase } from '../src/api/supply';

jest.mock('expo-file-system', () => ({ File: class {}, UploadType: { BINARY_CONTENT: 0, MULTIPART: 1 } }));

const NOW = Date.parse('2026-12-07T06:00:00Z');
const at = (days: number) => new Date(NOW + days * 86400_000).toISOString();
const OPTIONS: RaiseOptions = {
  orderId: 'o1', orderNumber: 'AB-1', customer: 'Fatima', paid: true, repeatReturns: 0,
  lines: [
    { itemId: 'a', name: 'Flare', unitPrice: 100, quantity: 2, returnableQuantity: 2, deliveredAt: at(-3), windowEnds: { ours: at(4), customer: at(1) }, returnableForCustomerReason: true },
    { itemId: 'b', name: 'Lamp', unitPrice: 50, quantity: 1, returnableQuantity: 1, deliveredAt: at(-5), windowEnds: { ours: at(2), customer: at(-1) }, returnableForCustomerReason: false },
    { itemId: 'c', name: 'Not delivered', unitPrice: 50, quantity: 1, returnableQuantity: 0, deliveredAt: null, windowEnds: null, returnableForCustomerReason: true },
  ],
};
const photo = { publicId: 'k/photo0.jpg', provider: 'r2', name: 'p.jpg' };
const video = { publicId: 'k/video.mp4', provider: 'r2', name: 'v.mp4' };
const ready: RaiseDraft = { ...EMPTY_RAISE, picked: { a: { quantity: 2, reason: 'wrong_item' } }, description: 'Wrong colour', photos: [photo], video };

describe('raise a return (RV web RaiseReturnDialog)', () => {
  test('a reason is open until its own window ends; customer reasons need a returnable product', () => {
    expect(reasonState(OPTIONS.lines[0], 'wrong_item', NOW)).toEqual({ closed: false, blocked: false });
    expect(reasonState(OPTIONS.lines[0], 'changed_mind', NOW)).toEqual({ closed: false, blocked: false });
    expect(reasonState(OPTIONS.lines[1], 'changed_mind', NOW)).toEqual({ closed: true, blocked: true });
    expect(reasonState(OPTIONS.lines[1], 'transit_damage', NOW)).toEqual({ closed: false, blocked: false });
    expect(reasonState(OPTIONS.lines[2], 'wrong_item', NOW).closed).toBe(true);
  });

  test('what stops the form, in order', () => {
    const p = (d: Partial<RaiseDraft>, uploading = false) => raiseProblem(OPTIONS, { ...ready, ...d }, uploading, NOW);
    expect(p({})).toBe('');
    expect(p({ picked: {} })).toMatch(/Choose the item/);
    expect(p({ picked: { a: { quantity: 3, reason: 'wrong_item' } } })).toMatch(/how many/);
    expect(p({ picked: { a: { quantity: 1, reason: '' } } })).toMatch(/Choose why Flare/);
    expect(p({ picked: { b: { quantity: 1, reason: 'changed_mind' } } })).toMatch(/window.*closed/);
    expect(p({ description: '  ' })).toMatch(/what is wrong/);
    expect(p({ photos: [] })).toMatch(/at least one photo/);
    expect(p({ video: null })).toMatch(/unboxing video/);
    expect(p({ video: null, videoLink: 'http://drive.google.com/x' })).toMatch(/Only Google Drive or YouTube/);
    expect(p({ video: null, videoLink: 'https://evil.example/x' })).toMatch(/Only Google Drive or YouTube/);
    expect(p({ video: null, videoLink: 'https://youtu.be/abc' })).toBe('');
    expect(p({ picked: { a: { quantity: 1, reason: 'changed_mind' } } })).toMatch(/unused/);
    expect(p({ picked: { a: { quantity: 1, reason: 'changed_mind' } }, unused: true })).toBe('');
    expect(p({}, true)).toMatch(/Wait for the upload/);
  });

  test('the POST body is RV web’s: references only, never a price', () => {
    expect(raiseBody('o1', ready)).toEqual({
      orderId: 'o1', items: [{ itemId: 'a', quantity: 2, reason: 'wrong_item' }], description: 'Wrong colour',
      images: [{ publicId: 'k/photo0.jpg', provider: 'r2' }], video: { publicId: 'k/video.mp4', provider: 'r2', resourceType: 'video' },
    });
    const linked = raiseBody('o1', { ...ready, video: null, videoLink: ' https://youtu.be/abc ', picked: { a: { quantity: 1, reason: 'changed_mind' } }, unused: true });
    expect(linked).toMatchObject({ videoLink: 'https://youtu.be/abc', unusedDeclared: true });
    expect(linked).not.toHaveProperty('video');
    // An uploaded video wins over a typed link.
    expect(raiseBody('o1', { ...ready, videoLink: 'https://youtu.be/abc' })).not.toHaveProperty('videoLink');
  });

  test('POST /staff/returns/upload-targets asks for one slot; POST /staff/returns raises', async () => {
    const post = jest.fn(async (path: string) => (path.endsWith('upload-targets') ? { provider: 'r2', folder: 'f', uploads: [] } : { return: { id: 'r9', ref: 'RT-9', extra: 1 } }));
    const get = jest.fn(async () => ({ options: OPTIONS }));
    const api = createSupplyApi({ http: { post, get } as never, isWeb: false } as never);
    await api.returnUploadTargets('photo2', 'image/jpeg');
    expect(post).toHaveBeenCalledWith('/staff/returns/upload-targets', { files: [{ slot: 'photo2', contentType: 'image/jpeg' }] });
    expect(await api.returnRaiseOptions('o/1')).toBe(OPTIONS);
    expect(get).toHaveBeenCalledWith('/staff/returns/orders/o%2F1/options');
    expect(await api.raiseReturn(raiseBody('o1', ready))).toEqual({ id: 'r9', ref: 'RT-9' });
  });
});

describe('evidence files', () => {
  test('slots, types and the caps', () => {
    expect(evidenceSlot('video', 3)).toBe('video');
    expect(evidenceSlot('photo', 3)).toBe('photo3');
    expect(evidenceContentType('photo', { uri: 'f', mimeType: 'image/jpeg' })).toBe('image/jpeg');
    expect(evidenceContentType('photo', { uri: 'f', mimeType: 'application/pdf' })).toBe('');
    expect(evidenceContentType('video', { uri: 'f', mimeType: 'video/quicktime' })).toBe('video/quicktime');
    expect(evidenceContentType('video', { uri: 'file:///x/clip.MOV', mimeType: '' })).toBe('video/quicktime');
    expect(evidenceContentType('video', { uri: 'f', mimeType: 'image/gif' })).toBe('');
    expect(evidenceProblem('video', { uri: 'f', mimeType: 'video/mp4', size: 100 * 1024 * 1024 })).toBe('');
    expect(evidenceProblem('video', { uri: 'f', mimeType: 'video/mp4', size: 100 * 1024 * 1024 + 1 })).toMatch(/over 100MB.*Google Drive or YouTube/);
    expect(evidenceProblem('photo', { uri: 'f', mimeType: 'image/jpeg', size: 11 * 1024 * 1024 })).toMatch(/too large/);
    expect(evidenceProblem('video', { uri: 'f', mimeType: 'application/zip', name: 'a.zip' })).toMatch(/not a video/);
  });

  const r2: ReturnCredentials = { provider: 'r2', folder: 'f', uploads: [{ slot: 'video', uploadUrl: 'https://r2.test/put?sig=1', key: 'autobacs/returns/f/video.mp4', contentType: 'video/mp4' }] };
  const cld: ReturnCredentials = { provider: 'cloudinary', cloudName: 'demo', apiKey: 'k', timestamp: 17, folder: 'f', type: 'authenticated', signature: 's' };

  test('r2: one PUT with the signed content type; the key comes back as the reference', () => {
    expect(uploadRequest(r2, 'video', 'video', 'video/quicktime')).toEqual({ url: 'https://r2.test/put?sig=1', method: 'PUT', contentType: 'video/mp4' });
    expect(refFromUpload(r2, 'video', { status: 200, body: '' }, 'v.mp4')).toEqual({ publicId: 'autobacs/returns/f/video.mp4', provider: 'r2', name: 'v.mp4' });
    expect(() => refFromUpload(r2, 'video', { status: 403, body: '' }, 'v')).toThrow(/did not upload/);
    expect(() => uploadRequest({ provider: 'r2', folder: 'f', uploads: [] }, 'video', 'video', 'video/mp4')).toThrow(/could not be prepared/);
    // Never a plain-http address.
    expect(() => uploadRequest({ provider: 'r2', folder: 'f', uploads: [{ ...r2.uploads[0], uploadUrl: 'http://r2.test/put' }] } as ReturnCredentials, 'video', 'video', 'video/mp4')).toThrow(/misconfigured/);
  });

  test('cloudinary: a signed multipart POST; public_id comes back', () => {
    expect(uploadRequest(cld, 'photo0', 'photo', 'image/jpeg')).toEqual({
      url: 'https://api.cloudinary.com/v1_1/demo/image/upload', method: 'POST', contentType: 'image/jpeg',
      fields: { api_key: 'k', timestamp: '17', folder: 'f', type: 'authenticated', signature: 's' },
    });
    expect(uploadRequest(cld, 'video', 'video', 'video/mp4').url).toMatch(/\/video\/upload$/);
    expect(refFromUpload(cld, 'photo0', { status: 200, body: '{"public_id":"f/abc"}' }, 'p.jpg')).toEqual({ publicId: 'f/abc', provider: 'cloudinary', name: 'p.jpg' });
    expect(() => refFromUpload(cld, 'photo0', { status: 200, body: 'oops' }, 'p')).toThrow(/file id/);
    expect(() => uploadRequest({ ...cld, cloudName: 'a/../b' } as ReturnCredentials, 'photo0', 'photo', 'image/jpeg')).toThrow(/misconfigured/);
  });
});

describe('editing a return: new photos and a new video (RV web EditReturnForm)', () => {
  const r = {
    id: 'r1', updatedAt: '2026-12-01T00:00:00.000Z', problemDescription: 'Broken', can: {},
    lines: [{ key: 'k1', name: 'Flare', quantity: 1, reason: 'wrong_item' }],
    evidence: { images: [{}, {}], videoLink: '' },
  } as unknown as ReturnCase;

  test('added photos go as newImages beside the ones that stay', () => {
    const plan = editPlan(r, { ...initialEdit(r), keep: [1], added: [photo] });
    expect(plan.problem).toBe('');
    expect(plan.body).toEqual({ updatedAt: r.updatedAt, evidence: { keepImages: [1], newImages: [{ publicId: 'k/photo0.jpg', provider: 'r2' }] } });
  });
  test('a new video replaces a typed link; every old photo may go once a new one is added', () => {
    const plan = editPlan(r, { ...initialEdit(r), keep: [], added: [photo], video, videoLink: 'https://youtu.be/x' });
    expect(plan.problem).toBe('');
    expect(plan.body.evidence).toEqual({ keepImages: [], newImages: [{ publicId: 'k/photo0.jpg', provider: 'r2' }], video: { publicId: 'k/video.mp4', provider: 'r2', resourceType: 'video' } });
    expect(editPlan(r, { ...initialEdit(r), keep: [] }).problem).toMatch(/Keep at least one/);
    expect(editPlan(r, { ...initialEdit(r), added: [photo, photo, photo, photo] }).problem).toMatch(/up to 5 photos/);
  });
});
