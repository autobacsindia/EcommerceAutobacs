import { asksNextDate, cameIn, deadlineLine, emptyLeads, FIRST_LEAD_VIEW, followUpProblem, istAt, LEAD_SOURCES, nextChoices, type FollowUpForm } from '../src/lib/leads';
import { followUpBody, leadListPath } from '../src/api/leads';

const form = (f: Partial<FollowUpForm>): FollowUpForm => ({ status: '', note: '', nextAt: '', lateReason: '', ...f });
const web = { hasDeadline: false, lateReasonNeeded: false };
const meta = { hasDeadline: true, lateReasonNeeded: false };

describe('follow-up form rules (same as RV web; the server re-checks)', () => {
  test('a status is required; "Others" needs a note', () => {
    expect(followUpProblem(form({}), web)).toBe('Pick how the follow-up went.');
    expect(followUpProblem(form({ status: 'other', note: '  ' }), web)).toBe('Type what happened.');
    expect(followUpProblem(form({ status: 'other', note: 'Asked for brochure' }), web)).toBeNull();
    expect(followUpProblem(form({ status: 'responded' }), web)).toBeNull();
  });

  test('note over 500 characters is refused before sending', () => {
    expect(followUpProblem(form({ status: 'responded', note: 'x'.repeat(501) }), web)).toMatch(/under 500/);
  });

  test('website leads never ask for a next date; Meta does unless the status closes the lead', () => {
    expect(asksNextDate({ status: 'responded' }, web)).toBe(false);
    expect(asksNextDate({ status: 'responded' }, meta)).toBe(true);
    expect(asksNextDate({ status: 'converted' }, meta)).toBe(false);
    expect(asksNextDate({ status: 'not_interested' }, meta)).toBe(false);
    expect(asksNextDate({ status: '' }, meta)).toBe(false);
    expect(followUpProblem(form({ status: 'no_response' }), meta)).toBe('Pick when the next follow-up is due.');
    expect(followUpProblem(form({ status: 'no_response', nextAt: '2026-12-02T05:30:00.000Z' }), meta)).toBeNull();
    expect(followUpProblem(form({ status: 'converted' }), meta)).toBeNull();
  });

  test('a late Meta follow-up needs a reason of 5+ characters', () => {
    const late = { hasDeadline: true, lateReasonNeeded: true };
    expect(followUpProblem(form({ status: 'converted', lateReason: 'busy' }), late)).toBe('Say why this follow-up is late.');
    expect(followUpProblem(form({ status: 'converted', lateReason: 'Was on leave' }), late)).toBeNull();
    // Website leads have no deadline, so never a late reason.
    expect(followUpProblem(form({ status: 'responded' }), { hasDeadline: false, lateReasonNeeded: true })).toBeNull();
  });
});

describe('next follow-up choices are India time, whatever the phone zone', () => {
  test('morning IST offers this evening; an hour before that it does not', () => {
    const morning = new Date('2026-12-01T04:30:00Z'); // 10:00 IST
    const keys = nextChoices(morning, '18:00').map((c) => c.key);
    expect(keys).toEqual(['hour', 'evening', 'tomorrow', 'three']);
    const evening = nextChoices(morning, '18:00').find((c) => c.key === 'evening')!;
    expect(evening.at.toISOString()).toBe('2026-12-01T11:30:00.000Z'); // 17:00 IST, an hour before closing
    const january = nextChoices(new Date('2027-01-02T04:30:00Z'), '17:00')[1];
    expect([january.label, january.at.toISOString()]).toEqual(['This evening 4 pm', '2027-01-02T10:30:00.000Z']);
    expect(nextChoices(new Date('2026-12-01T12:00:00Z'), '18:00').map((c) => c.key)).toEqual(['hour', 'tomorrow', 'three']); // 17:30 IST
  });

  test('just before IST midnight, "tomorrow" is the next IST day', () => {
    const late = new Date('2026-12-01T18:20:00Z'); // 23:50 IST, 1 Dec
    expect(istAt(late, 1, 11).toISOString()).toBe('2026-12-02T05:30:00.000Z');
  });
});

test('deadline line', () => {
  const fmt = () => '2 Dec, 11:00 am';
  expect(deadlineLine(null, fmt)).toBe('');
  expect(deadlineLine({ at: 'x', overdue: false, overdueMinutes: 0 }, fmt)).toBe('Next follow-up 2 Dec, 11:00 am');
  expect(deadlineLine({ at: 'x', overdue: true, overdueMinutes: 45 }, fmt)).toBe('Overdue by 45 min');
  expect(deadlineLine({ at: 'x', overdue: true, overdueMinutes: 130 }, fmt)).toBe('Overdue by 2 h');
  expect(deadlineLine({ at: 'x', overdue: true, overdueMinutes: 3000 }, fmt)).toBe('Overdue by 2 d');
});

describe('new leads are visible', () => {
  // 26 Dec 2026: the lists opened on Mine, and new leads belong to nobody, so sales saw "No leads here."
  test('lists open on All', () => expect(FIRST_LEAD_VIEW).toBe('all'));
  test('an empty Mine points to the free leads, searched or not; other views do not', () => {
    for (const filtered of [false, true]) expect(emptyLeads('mine', filtered)).toMatchObject({ seeFree: true, text: expect.stringContaining('Free') });
    for (const v of ['all', 'free', 'overdue', 'today'] as const) expect(emptyLeads(v).seeFree).toBe(false);
    expect(emptyLeads('all', true).text).toContain('match');
  });
  test('website leads can be asked for newest first (the server’s default is its score); Meta is always newest first', () => {
    expect(leadListPath('website', { view: 'all', sort: 'newest' })).toBe('/staff/leads?view=all&status=open&sort=newest');
    expect(leadListPath('meta', { view: 'all', sort: 'newest' })).toBe('/staff/meta-leads?view=all');
  });
});

describe('a Meta lead says when it came in', () => {
  const now = new Date('2026-12-26T06:00:00Z');
  const at = (leadDate: string | null, dateHasTime = true, dateRaw = '') => cameIn({ leadDate, dateHasTime, dateRaw }, now);
  test('today, an earlier day, and last year, in India time', () => {
    expect(at('2026-12-26T05:10:00Z')).toBe('Came in today, 10:40 am');
    expect(at('2026-12-25T18:45:00Z')).toBe('Came in today, 12:15 am'); // already the 26th in India
    expect(at('2026-12-05T10:00:00Z')).toBe('Came in 5 Dec, 3:30 pm');
    expect(at('2025-12-05T10:00:00Z')).toBe('Came in 5 Dec 2025, 3:30 pm');
  });
  test('a day without a time shows no made-up time', () => expect(at('2026-12-04T18:30:00Z', false)).toBe('Came in 5 Dec'));
  test('undated or unreadable: what the sheet says, or "No date"', () => {
    expect(at(null)).toBe('No date');
    expect(at(null, false, 'last week')).toBe('Date in the sheet: last week');
    expect(at('nonsense')).toBe('No date');
  });
});

describe('lead requests', () => {
  test('list paths: website lists open leads; Meta can filter by due', () => {
    expect(leadListPath('website', { view: 'mine' })).toBe('/staff/leads?view=mine&status=open');
    expect(leadListPath('meta', { view: 'mine', due: 'overdue', cursor: 'abc' })).toBe('/staff/meta-leads?view=mine&due=overdue&cursor=abc');
    expect(leadListPath('website', { view: 'all', q: '  hilux  ' })).toBe('/staff/leads?view=all&status=open&q=hilux');
    expect(leadListPath('meta', { view: 'free', q: 'x'.repeat(80) })).toBe(`/staff/meta-leads?view=free&q=${'x'.repeat(60)}`);
  });

  test('follow-up body sends only what the server reads', () => {
    expect(followUpBody({ status: 'responded', note: '  hi  ' })).toEqual({ status: 'responded', note: 'hi' });
    expect(followUpBody({ status: 'no_response', note: '', nextAt: '2026-12-02T05:30:00.000Z', lateReason: '  ' }))
      .toEqual({ status: 'no_response', note: '', nextAt: '2026-12-02T05:30:00.000Z' });
    expect(followUpBody({ status: 'converted', note: '', lateReason: ' Was on leave ' })).toEqual({ status: 'converted', note: '', lateReason: 'Was on leave' });
  });
});

describe('lead sources (same tabs as RV web Follow-ups)', () => {
  test('a source goes to the website list as ?source=; All sends none', () => {
    const qs = (path: string) => new URLSearchParams(path.split('?')[1]);
    expect(qs(leadListPath('website', { view: 'mine', source: 'whatsapp_chat' })).get('source')).toBe('whatsapp_chat');
    expect(qs(leadListPath('website', { view: 'mine', source: '' })).get('source')).toBeNull();
    expect(qs(leadListPath('meta', { view: 'mine', source: 'whatsapp_chat' })).get('source')).toBeNull();
  });

  test('every source is one the server knows', () => {
    const known = ['consultation', 'payment_pending', 'payment_failed', 'payment_cancelled', 'order_cancelled', 'cart_abandoned', 'whatsapp_chat'];
    for (const o of LEAD_SOURCES) for (const s of o.value.split(',').filter(Boolean)) expect(known).toContain(s);
    expect(LEAD_SOURCES[0]).toEqual({ value: '', label: 'All' });
  });
});
