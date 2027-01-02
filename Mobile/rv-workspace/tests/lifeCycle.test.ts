/** The order life cycle in the app: what each form needs, and what is sent. The rules are the server's. */
import { createOpsApi, type InstallerJourney } from '../src/api/ops';
import { emptyDraft, stepBody, stepButton, stepMissing, stepTitle } from '../src/lib/installerJourney';
import { callMissing, feedbackMissing } from '../src/lib/lifeCycle';

test('a call needs the needs, a clear yes or no, and a day', () => {
  expect(callMissing({ needs: ' ', fitting: true, handoverDate: '2027-01-09' })).toMatch(/needs/);
  expect(callMissing({ needs: 'Mats', fitting: null, handoverDate: '2027-01-09' })).toMatch(/fitting/);
  expect(callMissing({ needs: 'Mats', fitting: false, handoverDate: '' })).toMatch(/handover date/);
  expect(callMissing({ needs: 'Mats', fitting: false, handoverDate: '2027-01-09' })).toBe('');
});

test('a problem after the handover needs words, a happy customer does not', () => {
  expect(feedbackMissing({ result: '', note: '' })).not.toBe('');
  expect(feedbackMissing({ result: 'problem', note: ' ' })).not.toBe('');
  expect(feedbackMissing({ result: 'good', note: '' })).toBe('');
});

test('each save goes to its own address with the copy it was made from', async () => {
  const calls: unknown[][] = [];
  const say = (method: string) => async (...a: unknown[]) => { calls.push([method, ...a]); return { lifeCycle: null }; };
  const api = createOpsApi({ http: { get: say('get'), put: say('put'), post: say('post') } as never, isWeb: false });
  expect(await api.lifeCycle('o1')).toBeNull();
  await api.saveLifeCycle('o1', 0, 'req-1', { what: 'call', body: { needs: 'Mats', fitting: false, handoverDate: '2027-01-09' } });
  await api.saveLifeCycle('o1', 1, 'req-2', { what: 'release', body: { reason: 'Urgent' } });
  await api.saveLifeCycle('o1', 2, 'req-3', { what: 'feedback', body: { result: 'good', note: '' } });
  expect(calls).toEqual([
    ['get', '/staff/life-cycle/o1'],
    ['put', '/staff/life-cycle/o1/call', { needs: 'Mats', fitting: false, handoverDate: '2027-01-09', rev: 0, requestId: 'req-1' }],
    ['post', '/staff/life-cycle/o1/release', { reason: 'Urgent', rev: 1, requestId: 'req-2' }],
    ['put', '/staff/life-cycle/o1/feedback', { result: 'good', note: '', rev: 2, requestId: 'req-3' }],
  ]);
});

test('the first product check is named for when it reaches us; letting it go needs a reason', () => {
  const j = { lifeCycle: true, checklist: [] } as unknown as InstallerJourney;
  expect([stepButton({ step: 'before', text: 'Check before dispatch' }, j), stepTitle('before', j)]).toEqual(['Check the product', 'Check the product now that it has reached us']);
  expect(stepTitle('before', { ...j, lifeCycle: false })).toBe('Check the product before dispatch');
  const d = emptyDraft('release', '2027-01-02');
  expect(stepMissing('release', j, d)).toBe('Write the reason.');
  expect(stepBody('release', j, { ...d, note: 'Straight there ' })).toEqual({ note: 'Straight there' });
});
