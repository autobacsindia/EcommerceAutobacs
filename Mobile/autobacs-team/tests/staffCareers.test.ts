import { createCareersApi } from '../src/api/careers';
import { ApiError, type Http } from '../src/api/http';
import { defaultSubject, isFormatted, plainNotes, replyFailure, replyOutcome, statusQuestion } from '../src/staff/careers';

const reply = (status: 'sent' | 'sending' | 'failed') => ({ key: 'k', subject: 's', text: 't', status, createdAt: '' });

describe('replying to an applicant', () => {
  test('"Sent" only when the server says it was; then the next one is a new draft', () => {
    expect(replyOutcome({ outcome: 'sent', reply: reply('sent') }, 'a@x')).toMatchObject({ ok: true, spent: true, text: 'Sent to a@x.' });
    expect(replyOutcome({ outcome: 'duplicate', reply: reply('sending') }, 'a@x')).toMatchObject({ ok: false, spent: false });
  });
  test('the server settled it as failed: the draft is spent', () => {
    expect(replyFailure(new ApiError('Mailbox full', 502, undefined, { outcome: 'failed', reply: reply('failed') }))).toMatchObject({ spent: true, text: 'Not sent. Mailbox full' });
    expect(replyFailure(new ApiError('x', 502, undefined, { outcome: 'duplicate', reply: reply('failed') })).spent).toBe(true);
  });
  test('no answer: the same key is kept, so trying again cannot mail twice', () => {
    for (const err of [new ApiError('offline', 0), new ApiError('gateway', 504), new Error('x')]) {
      expect(replyFailure(err)).toMatchObject({ ok: false, spent: false, text: expect.stringMatching(/could not confirm/) });
    }
  });
  test('refused before sending (a bad subject): says not sent, same draft', () => {
    expect(replyFailure(new ApiError('Subject is required', 400))).toMatchObject({ spent: false, text: 'Not sent. Subject is required' });
  });
});

test('rejecting warns about the email; the subject is the website’s', () => {
  expect(statusQuestion('Kiran', 'rejected')).toMatch(/emailed the rejection notice/);
  expect(statusQuestion('Kiran', 'hired')).toBe('Change Kiran’s status to Hired?');
  expect(defaultSubject('Fitter')).toBe('Your application for Fitter — Autobacs India');
});
test('notes formatted on the website are read here, never flattened by a save', () => {
  expect(isFormatted('<p>Good</p>')).toBe(true);
  expect(isFormatted('5 < 6, call back')).toBe(false);
  expect(plainNotes('<p>Good &amp; keen</p><ul><li>Tall</li><li>Fast</li></ul>')).toBe('Good & keen\n• Tall\n• Fast');
});

test('talks to the website’s careers routes; page numbers become "Show more"', async () => {
  const calls: unknown[] = [];
  const rec = (m: string) => async (path: string, body?: unknown) => {
    calls.push([m, path, body]);
    return { applications: [{ _id: 'a1', fullName: 'K' }], pagination: { pages: 2 }, postings: [{ _id: 'r1', status: 'open' }], application: { _id: 'a1' } };
  };
  const a = createCareersApi({ get: rec('GET'), post: rec('POST'), put: rec('PUT'), patch: rec('PATCH') } as unknown as Http);
  expect(await a.applicants('new')).toEqual({ items: [expect.objectContaining({ id: 'a1' })], nextCursor: '2' });
  expect((await a.applicants('', '2')).nextCursor).toBeNull();
  expect((await a.applicant('a1')).id).toBe('a1');
  await a.setApplicantStatus('a1', 'rejected');
  await a.reply('a1', { key: 'k', subject: 's', message: 'm' });
  expect((await a.roles(''))[0].id).toBe('r1');
  await a.setRoleStatus('r1', 'closed');
  expect(calls).toEqual([
    ['GET', '/careers/admin/applications?page=1&limit=25&status=new', undefined],
    ['GET', '/careers/admin/applications?page=2&limit=25', undefined],
    ['GET', '/careers/admin/applications/a1', undefined],
    ['PATCH', '/careers/admin/applications/a1', { status: 'rejected' }],
    ['POST', '/careers/admin/applications/a1/reply', { key: 'k', subject: 's', message: 'm' }],
    ['GET', '/careers/admin/postings', undefined],
    ['PUT', '/careers/admin/postings/r1', { status: 'closed' }],
  ]);
});
