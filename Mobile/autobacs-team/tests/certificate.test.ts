/**
 * Medical certificate (sick leave longer than N days). The server decides; the
 * phone mirrors the rule to warn early and checks a picked file before upload.
 */
import {
  certificateAfterDays, certificateRule, certificateState, checkPickedFile, needsCertificate, normaliseFile,
} from '../src/lib/certificate';
import { createMockApi } from '../src/api/mock';

describe('medical certificate rule (same as the server)', () => {
  test('more than N days needs one; N or fewer does not; half days count', () => {
    const sl = { documentAfterDays: 2 };
    expect(needsCertificate(sl, 4)).toBe(false); // 2 days
    expect(needsCertificate(sl, 5)).toBe(true); // 2.5 days
    expect(needsCertificate(sl, 6)).toBe(true);
  });
  test('no rule, unknown dates or no type → never', () => {
    expect(needsCertificate({ documentAfterDays: 0 }, 20)).toBe(false);
    expect(needsCertificate({}, 20)).toBe(false);
    expect(needsCertificate(null, 20)).toBe(false);
    expect(needsCertificate({ documentAfterDays: 2 }, null)).toBe(false);
    expect(certificateAfterDays(undefined)).toBe(0);
  });
  test('the sentence says how many days', () => {
    expect(certificateRule(2)).toMatch(/^More than 2 days of sick leave needs a medical certificate/);
    expect(certificateRule(1)).toMatch(/^More than 1 day /);
  });
});

describe('picked file checks', () => {
  test('PDF and photos are fine; image/jpg is read as JPEG', () => {
    expect(checkPickedFile(normaliseFile({ uri: 'f://a', name: 'c.pdf', mimeType: 'application/pdf', size: 1000 }))).toBeNull();
    const jpg = normaliseFile({ uri: 'f://a', name: 'c.jpg', mimeType: 'image/jpg' });
    expect(jpg.mimeType).toBe('image/jpeg');
    expect(checkPickedFile(jpg)).toBeNull();
  });
  test('a missing type is taken from the file name', () => {
    expect(normaliseFile({ uri: 'f://a', name: 'scan.PDF', mimeType: '' }).mimeType).toBe('application/pdf');
  });
  test('other files and files over 10 MB are refused with a plain reason', () => {
    expect(checkPickedFile(normaliseFile({ uri: 'f://a', name: 'notes.docx', mimeType: 'application/msword' })))
      .toMatch(/PDF or a photo/);
    expect(checkPickedFile(normaliseFile({ uri: 'f://a', name: 'iphone.heic', mimeType: 'image/heic' }))).toMatch(/PDF or a photo/);
    expect(checkPickedFile({ uri: 'f://a', name: 'big.pdf', mimeType: 'application/pdf', size: 11 * 1024 * 1024 })).toMatch(/too big/);
  });
});

describe('request state', () => {
  test('needed only while waiting; added wins; ordinary leave shows nothing', () => {
    const cert = { documentId: 'd', fileName: 'c.pdf', mimeType: 'application/pdf', at: '2026-12-03' };
    expect(certificateState({ status: 'pending_hr', documentRequired: true, certificate: null })).toBe('needed');
    expect(certificateState({ status: 'pending_head', documentRequired: true })).toBe('needed');
    expect(certificateState({ status: 'pending_hr', documentRequired: true, certificate: cert })).toBe('added');
    expect(certificateState({ status: 'rejected', documentRequired: true, certificate: null })).toBe('none');
    expect(certificateState({ status: 'pending_hr', documentRequired: false })).toBe('none');
  });
});

describe('demo API', () => {
  test('3 days of sick leave needs a certificate, which can then be attached', async () => {
    const api = createMockApi();
    const { request } = await api.applyLeave({ clientRequestId: 'cert-1', leaveType: 'sl', from: '2027-03-02', to: '2027-03-04', reason: 'Fever' });
    expect(request.documentRequired).toBe(true);
    const after = await api.attachLeaveCertificate(request.id, { uri: 'f://c', name: 'c.pdf', mimeType: 'application/pdf' });
    expect(after.certificate).toMatchObject({ fileName: 'c.pdf' });
    expect(certificateState(after)).toBe('added');
  });
  test('cancelled requests take no certificate', async () => {
    const api = createMockApi();
    const { request } = await api.applyLeave({ clientRequestId: 'cert-2', leaveType: 'sl', from: '2027-03-02', to: '2027-03-04', reason: 'Fever' });
    await api.cancelLeave(request.id);
    await expect(api.attachLeaveCertificate(request.id, { uri: 'f://c', name: 'c.pdf', mimeType: 'application/pdf' })).rejects.toThrow(/waiting/);
  });
});
