import { createQueuesApi, queuePaths, type SiteErrorDetail } from '../src/api/queues';
import { messageMonths, messagesPath, NO_MESSAGE_FILTERS } from '../src/api/customerMessages';
import type { Http } from '../src/api/http';
import { filterQuery, listFilters } from '../src/lib/listFilters';
import { cameBack, contextLine, latestSamples, noiseLabel, sampleCustomer, sampleDevice, statusLine, stepLabel } from '../src/lib/siteErrors';

const err = (p: Partial<SiteErrorDetail> = {}): SiteErrorDetail => ({ _id: 'e', feature: 'payment', message: 'm', count: 1, firstSeenAt: 'a', lastSeenAt: 'b', status: 'open', ...p });
const when = (d: string) => `[${d}]`;

test('list and detail ask what RV web asks; All sends no status', async () => {
  const f = filterQuery(listFilters.siteErrors([{ value: 'payment', label: 'Payment' }, { value: 'careers', label: 'Careers' }]), { feature: 'payment', days: 'custom', daysFrom: '2026-12-01', daysTo: '2026-12-02' }, 'upi', '2026-12-29');
  expect(queuePaths.siteErrors('noise', 'c1', f)).toBe('/client-errors?q=upi&feature=payment&from=2026-12-01&to=2026-12-02&status=noise&cursor=c1');
  expect(queuePaths.siteErrors('all')).toBe('/client-errors');
  // One part of the site only: nothing to choose between.
  expect(listFilters.siteErrors([{ value: 'payment', label: 'Payment' }]).map((d) => d.key)).toEqual(['days']);
  const paths: string[] = [];
  await createQueuesApi({ get: async (p: string) => { paths.push(p); return {}; } } as unknown as Http).siteError('a/b');
  expect(paths).toEqual(['/client-errors/a%2Fb']);
});

test('what happened to it, in words', () => {
  expect(statusLine(err(), when)).toBe('Open');
  expect(statusLine(err({ status: 'resolved', resolvedAt: 'd', resolvedBy: { name: 'Asha' }, resolvedNote: 'PR 12' }), when)).toBe('Resolved [d] by Asha: PR 12');
  expect(statusLine(err({ reopenedAt: 'd', reopenCount: 2, resolvedNote: 'PR 12' }), when)).toBe('Open. It came back [d] after being resolved (2 times). The fix that did not hold: PR 12');
  expect(statusLine(err({ status: 'noise', noiseRule: 'link-scanner' }), when)).toContain('Email link scanner');
  expect([cameBack(err({ reopenedAt: 'd', reopenCount: 1 })), cameBack(err({ reopenedAt: 'd', reopenCount: 3 })), cameBack(err({ status: 'resolved', reopenedAt: 'd' })), cameBack(err())])
    .toEqual(['Came back after fix', 'Came back after fix ×3', null, null]);
  expect([stepLabel('verify'), stepLabel('brand-new'), stepLabel(), noiseLabel('x')]).toEqual(['Payment check failed', 'brand-new', 'Error', 'Customer’s browser or app']);
});

test('examples: newest first, and gaps are said plainly', () => {
  expect(latestSamples({ samples: [{ at: '1' }, { at: '2' }] }).map((s) => s.at)).toEqual(['2', '1']);
  expect(latestSamples({})).toEqual([]);
  expect([sampleDevice({ at: '1' }), sampleDevice({ at: '1', browser: 'Chrome', os: 'Android', release: 'r1' })]).toEqual(['Unknown browser', 'Chrome · Android · deploy r1']);
  expect([sampleCustomer({ at: '1' }), sampleCustomer({ at: '1', user: { _id: 'u' } }), sampleCustomer({ at: '1', user: { _id: 'u', name: 'A', email: 'a@b' } })]).toEqual(['Not signed in', 'Signed-in customer', 'A (a@b)']);
  expect(contextLine({ at: '1', context: { a: 1, b: 'x' } })).toBe('a: 1 · b: x');
});

test('messages to customers: every period, and one not picked yet narrows nothing', () => {
  const NOW = new Date('2026-12-29T20:00:00.000Z'); // 30 Dec in India
  const p = (f: Partial<typeof NO_MESSAGE_FILTERS>) => messagesPath({ ...NO_MESSAGE_FILTERS, ...f }, null, NOW).split('?')[1] ?? '';
  expect(p({ period: 'yesterday' })).toBe('day=2026-12-29');
  expect(p({ period: 'week' })).toBe('from=2026-12-24&to=2026-12-30');
  expect([p({ period: 'day', day: '2026-12-02' }), p({ period: 'day' })]).toEqual(['day=2026-12-02', '']);
  expect([p({ period: 'oneMonth', month: '2026-11' }), p({ period: 'oneMonth' })]).toEqual(['month=2026-11', '']);
  expect([p({ period: 'between', from: '2026-12-01' }), p({ period: 'between', from: '2026-12-01', to: '2026-12-03' })]).toEqual(['from=2026-12-01', 'from=2026-12-01&to=2026-12-03']);
  // A date left over from another period is not sent.
  expect(p({ period: 'today', day: '2026-12-02', from: '2026-12-01' })).toBe('day=2026-12-30');
  expect([p({ status: 'retrying' }), p({ status: 'test' })]).toEqual(['status=retrying', 'status=test']);
  expect(messageMonths('2026-12-29').map((m) => m.value)).toEqual(['2026-12', '2026-11', '2026-10', '2026-09']);
});
