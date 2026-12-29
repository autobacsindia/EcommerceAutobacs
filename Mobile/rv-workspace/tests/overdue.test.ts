/** The reason for an overdue parcel: what is sent, what is refused, and that a retry adds one entry. */
import { ApiError, type Http } from '../src/api/http';
import { createWorkApi } from '../src/api/work';
import { overdueFields, overdueProblem, type OverdueInput } from '../src/lib/overdue';

const input: OverdueInput = { code: 'courier_delay', note: ' stuck at hub ', expectedDate: '2026-12-20', requestId: 'r1' };
const make = (over: Partial<Http>) => createWorkApi({ http: over as Http, baseUrl: 'https://api.example.test/api/v1', downloadPdf: async () => '' });

test('a reason is needed, and "Other" needs the note', () => {
  expect(overdueProblem({ code: '', note: 'x', file: null })).toBe('Choose a reason.');
  expect(overdueProblem({ code: 'other', note: '  ', file: null })).toBe('Say what happened.');
  expect(overdueProblem({ code: 'address_issue', note: '', file: null })).toBe('');
});

test('without a file: JSON with the date on screen; a retry sends the same requestId', async () => {
  const calls: unknown[] = [];
  const api = make({ put: (async (path: string, body: unknown) => { calls.push({ path, body }); return { order: { id: 'o1' } }; }) as Http['put'] });
  await api.giveOverdueReason('o1', 's1', input);
  await api.giveOverdueReason('o1', 's1', input);
  const sent = { path: '/staff/work/orders/o1/parcels/s1/overdue-reason', body: { code: 'courier_delay', note: 'stuck at hub', expectedDate: '2026-12-20', requestId: 'r1' } };
  expect(calls).toEqual([sent, sent]);
});

test('with a file it is a multipart PUT; a refusal comes back in the server words', async () => {
  const seen: unknown[] = [];
  const api = make({
    upload: (async (path: string, form: FormData, method: string) => { seen.push(path, method, form.get('requestId'), form.has('file')); throw new ApiError('The file could not be uploaded, so the reason was not saved.', 502); }) as unknown as Http['upload'],
  });
  await expect(api.giveOverdueReason('o1', 's1', { ...input, file: { uri: 'file:///a.jpg', mimeType: 'image/jpeg' } })).rejects.toThrow('the reason was not saved');
  expect(seen).toEqual(['/staff/work/orders/o1/parcels/s1/overdue-reason', 'PUT', 'r1', true]);
});

test('a date that is not known is left out of the form', () => {
  expect(overdueFields({ ...input, expectedDate: null }).map(([k]) => k)).toEqual(['code', 'note', 'requestId']);
});
