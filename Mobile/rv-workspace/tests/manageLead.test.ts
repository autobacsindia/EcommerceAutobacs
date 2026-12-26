import { createLeadsApi } from '../src/api/leads';
import type { Http } from '../src/api/http';
import { META_FIELDS, changedOnly, readableLabel } from '../src/lib/leadDetails';

const calls: unknown[][] = [];
const rec = (name: string, answer: unknown = {}) => async (...a: unknown[]) => { calls.push([name, ...a]); return answer; };
const api = (people: unknown) => createLeadsApi({ get: rec('get', people), post: rec('post'), patch: rec('patch') } as unknown as Http);

test('nobody to move to unless the server names them', async () => {
  expect(await api({ people: [{ repId: 'r', name: 'R' }] }).websitePeople()).toEqual([]);
  expect(await api({ people: [] }).metaPeople()).toEqual([]);
  expect(await api({ sellers: [{ userId: 'u', name: 'U' }] }).websitePeople()).toHaveLength(1);
});

test('an edit says what it was opened with, so another save is not overwritten', async () => {
  calls.length = 0;
  const was = { name: 'A', phone: '1', email: '' };
  await api({}).websiteEdit('l1', { ...was, name: 'B' }, was);
  await api({}).metaEdit('m1', { revision: 3, changes: { name: 'B' }, extras: {} });
  await api({}).metaMove('m1', 'u');
  await api({}).websiteMove('l1', 'u');
  expect(calls).toEqual([
    ['patch', '/staff/leads/l1', { name: 'B', phone: '1', email: '', seen: was }],
    ['patch', '/staff/meta-leads/m1', { revision: 3, changes: { name: 'B' }, extras: {} }],
    ['post', '/staff/meta-leads/m1/reassign', { userId: 'u' }],
    ['post', '/staff/leads/l1/reassign', { userId: 'u' }],
  ]);
});

test('only changed fields are sent; clearing one counts', () => {
  expect(changedOnly({ a: '1', b: '2', c: '' }, { a: '1', b: '', c: 'x' })).toEqual({ b: '', c: 'x' });
  expect(readableLabel('which_vehicle_do_you_own_?')).toBe('Which vehicle do you own?');
  expect(META_FIELDS).toHaveLength(9);
});
