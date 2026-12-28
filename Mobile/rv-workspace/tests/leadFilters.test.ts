/** The lead filters send exactly what RV web sends, so app and web list the same leads. */
import { leadListPath } from '../src/api/leads';
import { anyFilter, cameInRange, FOLLOW_UP_FILTERS, NO_FILTERS } from '../src/lib/leadFilters';

const qs = (path: string) => Object.fromEntries(new URLSearchParams(path.split('?')[1]));

test('Meta: person, follow-up, deadline and sheet tab', () => {
  expect(qs(leadListPath('meta', { view: 'free', person: 'u1', followUp: 'none', due: 'overdue', tab: 'Fortuner Suspension' })))
    .toEqual({ view: 'all', owner: 'u1', followUp: 'none', due: 'overdue', tab: 'Fortuner Suspension' });
});

test('website: person has its own view; status, came-in days and order', () => {
  expect(qs(leadListPath('website', { view: 'all', person: 'r1', status: 'won', followUp: 'whatsapp', from: '2026-12-01', to: '2026-12-02', sort: 'updated' })))
    .toEqual({ view: 'person', rep: 'r1', status: 'won', followUp: 'whatsapp', from: '2026-12-01', to: '2026-12-02', sort: 'updated' });
});

test('Resolved keeps its view with a person, and never sends status, order or deadline', () => {
  expect(qs(leadListPath('website', { view: 'resolved', person: 'r1', status: 'won', sort: 'score' }))).toEqual({ view: 'resolved', rep: 'r1' });
  expect(qs(leadListPath('meta', { view: 'resolved', person: 'u1', due: 'today' }))).toEqual({ view: 'resolved', owner: 'u1' });
});

test('no filters: the same request as before', () => {
  expect(leadListPath('meta', { view: 'all', person: '', followUp: '', due: undefined, tab: '' })).toBe('/staff/meta-leads?view=all');
});

test('came-in choices are India days, both ends included, across a month end', () => {
  expect(cameInRange('week', '2027-01-03')).toEqual({ from: '2026-12-28', to: '2027-01-03' });
  expect(cameInRange('yesterday', '2027-01-01')).toEqual({ from: '2026-12-31', to: '2026-12-31' });
  expect(cameInRange('')).toEqual({});
});

test('"Clear" shows only for filters the open list uses', () => {
  expect(anyFilter('meta', NO_FILTERS, false)).toBe(false);
  expect(anyFilter('meta', { ...NO_FILTERS, due: 'today' }, false)).toBe(true);
  expect(anyFilter('meta', { ...NO_FILTERS, due: 'today' }, true)).toBe(false);
  expect(anyFilter('website', { ...NO_FILTERS, tab: 'x' }, false)).toBe(false);
});

test('every follow-up choice is one the server accepts (config/leadConstants.js)', () => {
  expect(FOLLOW_UP_FILTERS.map((f) => f.value).sort()).toEqual(['converted', 'no_response', 'none', 'not_interested', 'other', 'responded', 'whatsapp']);
});
