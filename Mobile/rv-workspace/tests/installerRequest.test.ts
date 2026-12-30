/**
 * "Customer needs an installer" in the app: the requests it sends, what Operations'
 * form starts with, and who gets the list. Rights and rules are the server's.
 */
import { createOpsApi, opsPaths, type InstallerRequest } from '../src/api/ops';
import { createMockOpsApi } from '../src/api/opsMock';
import { detailsStart, pickedDetails, readablePhone } from '../src/lib/installerRequest';

const request: InstallerRequest = {
  status: 'needed', statusLabel: 'Installer needed', note: 'At home', neededAt: '2026-12-29T06:00:00Z', neededBy: 'Asha', neededByTeam: 'sales',
  installer: null, operationsNote: 'Called two', updatedAt: '2026-12-29T06:00:00Z',
};

test('the paths', () => {
  expect(opsPaths.installerRequests({ status: 'needed' })).toBe('/staff/order-installers?status=needed');
  expect(opsPaths.installerRequests({ status: 'found', q: ' 98470 ', cursor: 'c' })).toBe('/staff/order-installers?status=found&q=98470&cursor=c');
  expect(opsPaths.orderInstaller('a/b', 'details')).toBe('/staff/order-installers/a%2Fb/details');
});

test('each step sends the copy it was made from, and returns the server’s answer', async () => {
  const calls: unknown[][] = [];
  const answer = { installer: { orderId: 'o', rev: 2 } };
  const http = {
    get: async (...a: unknown[]) => { calls.push(['get', ...a]); return answer; },
    post: async (...a: unknown[]) => { calls.push(['post', ...a]); return answer; },
    put: async (...a: unknown[]) => { calls.push(['put', ...a]); return answer; },
  };
  const api = createOpsApi({ http: http as never, isWeb: false });
  const details = { status: 'found' as const, name: 'Ravi', phone: '', place: '', date: '', note: '', installerId: null };
  expect(await api.orderInstaller('o')).toEqual(answer.installer);
  await api.markInstallerNeeded('o', 'x');
  await api.editInstallerNote('o', 1, 'y');
  await api.removeInstallerNeed('o', 1, 'z');
  await api.recordInstaller('o', 1, details);
  expect(calls).toEqual([
    ['get', '/staff/order-installers/o'],
    ['post', '/staff/order-installers/o', { note: 'x' }],
    ['put', '/staff/order-installers/o/note', { note: 'y', rev: 1 }],
    ['post', '/staff/order-installers/o/remove', { rev: 1, reason: 'z' }],
    ['put', '/staff/order-installers/o/details', { ...details, rev: 1 }],
  ]);
});

test('an empty answer from the list is an empty list', async () => {
  const api = createOpsApi({ http: { get: async () => ({}) } as never, isWeb: false });
  expect(await api.installerRequests({ status: 'needed' })).toEqual({ requests: [], nextCursor: null });
});

test('the form starts on Found while looking, and keeps what is there', () => {
  expect(detailsStart(request)).toEqual({ status: 'found', name: '', phone: '', place: '', date: '', note: 'Called two', installerId: null, workshop: '', address: '' });
  const installer = { installerId: 'i1', name: 'Ravi', phone: '+919847012345', place: 'Kochi', date: '2027-01-04' };
  expect(detailsStart({ ...request, status: 'done', installer })).toMatchObject({ status: 'done', name: 'Ravi', phone: '98470 12345', installerId: 'i1', date: '2027-01-04' });
});

test('one from our list fills name, phone and place; other numbers stay as typed', () => {
  expect(pickedDetails({ _id: 'i1', name: 'Garage', city: 'Kochi', state: 'Kerala', phone: '+919847012345', address: 'MG Road' } as never))
    .toEqual({ installerId: 'i1', name: 'Garage', phone: '98470 12345', place: 'MG Road, Kochi, Kerala' });
  expect(readablePhone('0484 2345678')).toBe('0484 2345678');
});

describe('the demo copy behaves like the server', () => {
  const as = (team: string) => { process.env.EXPO_PUBLIC_WS_MOCK_TEAM = team; return createMockOpsApi(); };
  afterEach(() => { delete process.env.EXPO_PUBLIC_WS_MOCK_TEAM; });

  test('a seller marks and takes it off, but cannot record or open the list', async () => {
    const api = as('sales');
    const marked = await api.markInstallerNeeded('o2', 'Weekend');
    expect(marked).toMatchObject({ rev: 1, request: { status: 'needed', note: 'Weekend' }, can: { mark: false, remove: true, record: false } });
    expect(await api.removeInstallerNeed('o2', 1, '')).toMatchObject({ rev: 2, request: null, can: { mark: true } });
    await expect(api.installerRequests({ status: 'needed' })).rejects.toMatchObject({ status: 403 });
  });

  test('operations records who they found; an old copy is refused', async () => {
    const api = as('operations');
    const details = { ...detailsStart(request), name: 'Ravi' };
    expect(await api.recordInstaller('o1', 1, details)).toMatchObject({ rev: 2, request: { status: 'found', installer: { name: 'Ravi' } } });
    await expect(api.recordInstaller('o1', 1, details)).rejects.toMatchObject({ status: 409 });
    await expect(api.recordInstaller('o1', 2, { ...details, name: ' ' })).rejects.toMatchObject({ status: 400 });
    expect((await api.installerRequests({ status: 'needed' })).requests).toEqual([]);
    expect((await api.installerRequests({ status: 'found' })).requests).toHaveLength(1);
  });
});
