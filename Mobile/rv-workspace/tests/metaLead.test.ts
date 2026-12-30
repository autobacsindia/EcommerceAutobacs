/** Meta leads and website leads: what the app shows and sends matches RV web. */
import { createLeadsApi, leadListPath } from '../src/api/leads';
import { ApiError, type Http } from '../src/api/http';
import type { MetaLeadDetail, MetaLeadSync } from '../src/api/types';
import { leadDateChange } from '../src/lib/leadDetails';
import { CAME_IN_FILTERS, FIRST_SORT, leadDays, NO_FILTERS, pickFrom, PICK_DAYS } from '../src/lib/leadFilters';
import { activityCells, alsoLine, fromTheSheet, lateBecause, lateBy, mayAsk, movedLine, readableValue, sheetDetails, sheetState, syncNotes } from '../src/lib/metaLead';

const lead = (p: Partial<MetaLeadDetail> = {}): MetaLeadDetail => ({
  id: 'm1', tab: 'Lights', leadDate: '2026-12-01T05:30:00.000Z', dateRaw: '', dateHasTime: true, name: 'A', phone: '', email: '', contactHidden: false,
  product: 'Bar', campaign: '', status: '', followingUp: { userId: 'u2', name: 'Anu', at: null, mine: false }, followUpStatus: null, quietDays: 0, nextFollowUp: null, history: [], ...p,
});

describe('ask for an explanation', () => {
  const open = { question: 'Why?', askedBy: 'Head', askedAt: '2026-12-01T05:30:00Z', answer: '', answeredAt: null, open: true, canAnswer: false };
  test('only a reviewer, about someone else, one question at a time, on an open lead', () => {
    expect(mayAsk(lead(), true)).toBe(true);
    expect(mayAsk(lead(), false)).toBe(false);
    expect(mayAsk(lead({ followingUp: null }), true)).toBe(false);
    expect(mayAsk(lead({ followingUp: { userId: 'me', name: 'Me', at: null, mine: true } }), true)).toBe(false);
    expect(mayAsk(lead({ explanation: open }), true)).toBe(false);
    expect(mayAsk(lead({ explanation: { ...open, open: false } }), true)).toBe(true);
    expect(mayAsk(lead({ resolved: { at: '', by: '', reason: 'x', label: 'x', note: '' } as never }), true)).toBe(false);
  });
  test('the question and the answer go to their own addresses, and a refusal reaches the screen', async () => {
    const post = jest.fn().mockResolvedValueOnce({}).mockRejectedValueOnce(new ApiError('There is no question waiting on this lead.', 409));
    const api = createLeadsApi({ post } as unknown as Http);
    await api.metaAsk('m1', ' Why late? ');
    await expect(api.metaAnswer('m1', 'I was on leave')).rejects.toThrow('no question waiting');
    expect(post.mock.calls).toEqual([
      ['/staff/meta-leads/m1/explanation', { question: 'Why late?' }],
      ['/staff/meta-leads/m1/explanation/answer', { answer: 'I was on leave' }],
    ]);
  });
});

test('the sheet: what was typed, everything to read, and nothing empty', () => {
  const l = lead({ salesPerson: 'Anu', followUp1: 'Called', extras: [{ label: 'which_car?', value: 'thar_/_roxx', readOnly: true }, { label: 'link', value: 'https://a_b.c', readOnly: true }] });
  expect(fromTheSheet(l).map((x) => x.label)).toEqual(['Sales person', 'Follow-up 1']);
  const all = Object.fromEntries(sheetDetails(l).map((x) => [x.label, x.value]));
  expect(all).toMatchObject({ Date: '1 Dec 2026, 11:00 am', Name: 'A', 'Which car?': 'Thar / roxx', Link: 'https://a_b.c' });
  expect(all).not.toHaveProperty('Phone');
  expect(sheetDetails(lead({ leadDate: null, dateRaw: '32/13' }))[0]).toEqual({ label: 'Date', value: '32/13' });
  expect(readableValue('a_b@c.in')).toBe('a_b@c.in');
});

test('state lines; an older server that sends none of this shows none of it', () => {
  expect([alsoLine(lead()), sheetState(lead()), movedLine(undefined), lateBecause(lead())]).toEqual(['', '', '', '']);
  expect(alsoLine(lead({ others: [{ tab: 'Tyres', product: '', followingUp: 'Raj' }], inWebsiteLeads: true }))).toBe('Also enquired on Tyres (Raj following up) · Also in Website leads');
  expect(sheetState(lead({ removedFromSheet: true, sheet: { waiting: false, problem: 'ambiguous' } }))).toBe('No longer in the sheet');
  expect(sheetState(lead({ sheet: { waiting: false, problem: 'not_in_sheet' } }))).toBe('Not found in the sheet');
  expect([movedLine(1), movedLine(3)]).toEqual(['Moved 1 time', 'Moved 3 times']);
  const nextFollowUp = { at: 'T1', overdue: true, overdueMinutes: 5, dueSoon: false, lateReasonNeeded: false };
  expect(lateBecause(lead({ nextFollowUp, lateReason: { text: 'On leave', forDeadline: 'T1' } }))).toBe('On leave');
  expect(lateBecause(lead({ nextFollowUp, lateReason: { text: 'On leave', forDeadline: 'T0' } }))).toBe('');
});

describe('sheet warnings', () => {
  const sync = (p: Partial<MetaLeadSync> = {}): MetaLeadSync => ({ lastSuccessAt: '2026-12-01T05:30:00Z', connected: true, stale: false, columnsMoved: [], skippedTabs: [], ...p });
  const tones = (x?: MetaLeadSync) => syncNotes(x).map((n) => n.tone);
  test('healthy: only when it was updated', () => {
    expect(tones(undefined)).toEqual([]);
    expect(tones(sync())).toEqual(['grey']);
  });
  test('not connected, stale, skipped tabs and moved columns', () => {
    expect(tones(sync({ connected: false, stale: true, lastSuccessAt: null }))).toEqual(['info']);
    expect(tones(sync({ stale: true, skippedTabs: ['Old'], columnsMoved: ['Lights'] }))).toEqual(['warn', 'warn', 'warn']);
  });
  test('a write-back error says what waits and who to share the sheet with, and hides the not-found count', () => {
    const notes = syncNotes(sync({ writeBack: { pending: 1, notInSheet: 4, lastSuccessAt: null, error: 'No access.', robotEmail: 'bot@x.test' } }));
    expect(notes[0]).toEqual({ tone: 'bad', text: 'No access. 1 change is waiting and will be written automatically once this is fixed. In Google Sheets, tap Share and give bot@x.test Editor access.' });
    expect(notes).toHaveLength(2);
    expect(syncNotes(sync({ writeBack: { pending: 0, notInSheet: 1, lastSuccessAt: null, error: null, robotEmail: null } }))[0].text).toMatch(/^1 lead was not found/);
  });
});

test('team activity: missing numbers are a dash, late and open questions are marked', () => {
  const cells = activityCells({ userId: 'u', name: 'A', holding: 2, overdue: 1, dueToday: 0, openExplanations: 0, taken: 1, followUps: 3, onTime: 2, late: 1, rescheduled: 0, avgMinutesToFirst: null, onTimeRate: 67 });
  const by = Object.fromEntries(cells.map((c) => [c.label, c]));
  expect(by['Overdue now'].bad).toBe(true);
  expect(by['Questions open'].bad).toBe(false);
  expect(by['On time'].value).toBe('67%');
  expect(by['First follow-up'].value).toBe('—');
  expect([lateBy(59), lateBy(125), lateBy(1440), lateBy(4320)]).toEqual(['59 min', '2 h 5 min', '1 day', '3 days']);
});

test('changing the lead date: sent only when changed, in India time; emptied means no date', () => {
  const was = '2026-12-01T05:30:27.000Z';
  expect(leadDateChange(was, { date: '2026-12-01', time: '11:00' })).toEqual({ change: {} });
  expect(leadDateChange(was, { date: '2026-12-02', time: '00:15' }).change).toEqual({ leadDate: '2026-12-01T18:45:00.000Z' });
  expect(leadDateChange(was, { date: '', time: '' }).change).toEqual({ leadDate: null });
  expect(leadDateChange(null, { date: '', time: '' }).change).toEqual({});
  expect(leadDateChange(null, { date: '2026-02-30', time: '10:00' }).error).toBeTruthy();
});

describe('website leads filters', () => {
  test('opens newest first, so new leads are seen; hottest first is a choice', () => {
    expect(FIRST_SORT).toBe('newest');
    expect(leadListPath('website', { view: 'all', sort: 'score', source: 'consultation' })).toBe('/staff/leads?view=all&status=open&source=consultation&sort=score');
  });
  test('chosen days: the first day alone shows that day, and an end never comes before its start', () => {
    expect(CAME_IN_FILTERS.map((c) => c.value)).toContain(PICK_DAYS);
    const f = { ...NO_FILTERS, cameIn: PICK_DAYS };
    expect(leadDays(f)).toEqual({});
    const one = { ...f, ...pickFrom(f, '2026-12-05') };
    expect(leadDays(one)).toEqual({ from: '2026-12-05', to: '2026-12-05' });
    expect(pickFrom({ ...one, to: '2026-12-08' }, '2026-12-06')).toEqual({ from: '2026-12-06', to: '2026-12-08' });
    expect(pickFrom({ ...one, to: '2026-12-08' }, '2026-12-10')).toEqual({ from: '2026-12-10', to: '2026-12-10' });
    expect(leadDays({ ...f, from: '2026-1', to: '2026-12-08' })).toEqual({ to: '2026-12-08' });
    expect(leadDays({ ...NO_FILTERS, cameIn: 'yesterday', from: '2026-01-01' }, '2026-12-05')).toEqual({ from: '2026-12-04', to: '2026-12-04' });
  });
});
