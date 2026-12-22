import { createSalesApi } from '../src/api/sales';
import { createTeamsApi } from '../src/api/teams';
import type { Http } from '../src/api/http';
import { chaseText, formForLead, leadQuotePaths, leadRefOf, missingLine } from '../src/lib/leadQuote';
import { deadlineLine } from '../src/lib/leads';

const page = { quotes: [], nextCursor: null, chaseAfterDays: 3, scope: 'team' as const, summary: { count: 100, capped: true } };

test('the quotation keeps its lead only when one is given, and only the ids are sent', async () => {
  const posted: unknown[] = [];
  const http = { post: async (_p: string, body: unknown) => { posted.push(body); return { quotation: { id: 'q1' } }; } } as unknown as Http;
  const api = createSalesApi(http);
  const body = { notes: 'x' } as unknown as Parameters<typeof api.createQuotation>[0];
  await api.createQuotation(body);
  await api.createQuotation(body, { kind: 'meta', id: 'm1' });
  expect(posted).toEqual([{ notes: 'x' }, { notes: 'x', lead: { kind: 'meta', id: 'm1' } }]);
});

test('paths are the ones RV web calls', async () => {
  expect(leadQuotePaths.list('lead', 'a/1')).toBe('/staff/sales/leads/lead/a%2F1/quotations');
  expect(leadQuotePaths.prefill('meta', 'm1')).toBe('/staff/sales/leads/meta/m1/quote-prefill');
  expect(leadQuotePaths.chase()).toBe('/staff/sales/quotations-to-chase');
  expect(leadQuotePaths.chase('c 1')).toBe('/staff/sales/quotations-to-chase?cursor=c%201');
  const got: string[] = [];
  const http = { get: async (p: string) => { got.push(p); return {}; } } as unknown as Http;
  await createTeamsApi({ http, isWeb: false }).teamPoints('2026-12');
  expect(got).toEqual(['/incentives/team/points?month=2026-12']);
});

test('a link that does not name a lead properly starts an ordinary quotation', () => {
  expect(leadRefOf('meta', 'm1')).toEqual({ kind: 'meta', id: 'm1' });
  expect(leadRefOf('other', 'm1')).toBeNull();
  expect(leadRefOf('lead', '')).toBeNull();
  expect(leadRefOf('lead', ['a', 'b'])).toBeNull();
});

test('the form starts with the lead’s details and no items', () => {
  const f = formForLead({ customer: { name: 'Arun', phone: '9800000403', email: '' }, city: 'Kochi', vehicle: 'Thar', notes: 'Vehicle: Thar', missing: [] });
  expect(f.customer).toMatchObject({ name: 'Arun', phone: '9800000403' });
  expect(f.address.city).toBe('Kochi');
  expect(f.notes).toBe('Vehicle: Thar');
  expect(f.lines).toEqual([]);
  expect(f.saleType).toBe('');
});

test('what the lead could not fill is said in words', () => {
  expect(missingLine([])).toBe('');
  expect(missingLine(['city'])).toBe('The lead has no city. Ask the customer.');
  expect(missingLine(['name', 'phone', 'city'])).toBe('The lead has no name, mobile number or city. Ask the customer.');
});

test('quotes to chase: a capped count shows +, and an older server without one uses what is shown', () => {
  expect(chaseText(page, 20).title).toBe('Quotes to chase (100+)');
  expect(chaseText(page, 20).hint).toContain('3 days or more — the whole team.');
  expect(chaseText({ ...page, scope: 'mine', chaseAfterDays: 1, summary: undefined }, 2)).toMatchObject({ title: 'Quotes to chase (2)' });
  expect(chaseText({ ...page, scope: 'mine', chaseAfterDays: 1 }, 2).hint).toContain('1 day or more. Oldest');
});

test('a website lead’s late follow-up has no minutes, so it says since when', () => {
  expect(deadlineLine({ at: 'T', overdue: true }, (x) => x)).toBe('Overdue since T');
  expect(deadlineLine({ at: 'T', overdue: false }, (x) => x)).toBe('Next follow-up T');
  expect(deadlineLine(undefined, (x) => x)).toBe('');
});
