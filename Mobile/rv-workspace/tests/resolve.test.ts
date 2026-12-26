import { createResolveApi, resolvePath } from '../src/api/resolve';
import { leadListPath } from '../src/api/leads';
import type { Http } from '../src/api/http';
import { emptyLeads } from '../src/lib/leads';
import { resolvedLine, resolveMissing, stillOpen } from '../src/lib/resolve';
import { inboxListPath, INBOX_TABS, STATUS_CHIP } from '../src/lib/salesInbox';
import { chatListPath, emptyText } from '../src/lib/whatsapp';

const REASONS = [{ key: 'wrong_number', label: 'Wrong number', needsNote: false }, { key: 'other', label: 'Other', needsNote: true }];

describe('the resolve calls', () => {
  const post = jest.fn(async () => ({ outcome: 'resolved' }));
  const api = createResolveApi({ post, get: jest.fn() } as unknown as Http);
  beforeEach(() => post.mockClear());

  it('uses the same path as RV web for each kind', () => {
    expect(resolvePath('website', 'l1', 'resolve')).toBe('/staff/leads/l1/resolve');
    expect(resolvePath('meta', 'm1', 'reopen')).toBe('/staff/meta-leads/m1/reopen');
    expect(resolvePath('whatsapp', '+919800000401', 'resolve')).toBe('/staff/whatsapp-chats/%2B919800000401/resolve');
    expect(resolvePath('instagram', 'ig1', 'resolve')).toBe('/staff/instagram-chats/ig1/resolve');
  });

  it('a chat always says the newest message it showed, even when there is none; a lead does not', async () => {
    await api.resolve('whatsapp', 'p', { reason: 'other', note: ' spam ', lastInboundAt: 'T1' });
    await api.resolve('instagram', 'i', { reason: 'duplicate', note: '' });
    await api.resolve('website', 'l', { reason: 'duplicate', note: '', lastInboundAt: 'T1' });
    expect(post.mock.calls.map((c) => (c as unknown[])[1])).toEqual([
      { reason: 'other', note: 'spam', lastInboundAt: 'T1' },
      { reason: 'duplicate', note: '', lastInboundAt: null },
      { reason: 'duplicate', note: '' },
    ]);
  });
});

it('the form needs a reason, and a note for Other', () => {
  expect(resolveMissing(undefined, 'other', 'x')).toBe(true);
  expect(resolveMissing({ reasons: REASONS }, '', '')).toBe(true);
  expect(resolveMissing({ reasons: REASONS }, 'wrong_number', '')).toBe(false);
  expect(resolveMissing({ reasons: REASONS }, 'other', '  ')).toBe(true);
  expect(resolveMissing({ reasons: REASONS }, 'other', 'Spam')).toBe(false);
});

it('says who closed it and why, also when an old record has no name or date', () => {
  const fmt = () => '27 Dec, 4:10 pm';
  expect(resolvedLine({ at: 'x', by: 'Priya', reason: 'other', label: 'Other', note: '' }, fmt)).toBe('Resolved by Priya, 27 Dec, 4:10 pm: Other');
  expect(resolvedLine({ at: null, by: null, reason: null, label: 'Not interested', note: '' }, fmt)).toBe('Resolved: Not interested');
  expect(resolvedLine({ type: 'reopen', at: 'x', by: 'Arjun', label: null, note: '' }, fmt)).toBe('Opened again by Arjun, 27 Dec, 4:10 pm');
});

it('names what stays open', () => {
  expect(stillOpen('lead', { otherOpenLeads: 0, openQuotations: [] })).toEqual([]);
  expect(stillOpen('lead', { otherOpenLeads: 2, openQuotations: ['Q-1'] })).toEqual([expect.stringContaining('2 other open leads'), expect.stringContaining('Q-1')]);
  expect(stillOpen('chat', { otherOpenLeads: 1, openQuotations: [] })[0]).toContain('open lead');
});

it('the Resolved lists ask the server for their own view', () => {
  expect(leadListPath('website', { view: 'resolved', sort: 'newest', source: 'consultation', cursor: 'c' })).toBe('/staff/leads?view=resolved&source=consultation&cursor=c');
  expect(leadListPath('meta', { view: 'resolved' })).toBe('/staff/meta-leads?view=resolved');
  expect(chatListPath({ filter: 'resolved' })).toBe('/staff/whatsapp-chats?filter=resolved');
  expect(inboxListPath({ tab: 'resolved', view: 'mine' })).toBe('/staff/sales-inbox?tab=resolved&view=mine');
  expect(INBOX_TABS.at(-1)?.key).toBe('resolved');
  expect(STATUS_CHIP.lost?.text).toBe('Resolved');
  expect(emptyLeads('resolved')).toEqual({ text: 'No resolved leads here yet.', seeFree: false });
  expect(emptyText('resolved', '')).toBe('No resolved chats.');
});
