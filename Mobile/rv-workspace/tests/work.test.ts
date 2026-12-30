/**
 * The work sections' calls: the exact paths and bodies RV web's endpoints read,
 * that decisions carry the version on screen (rev / priceKey / stepCount /
 * previousDate) so a stale one is refused, and that nothing sends a figure.
 */
import { clientId, createWorkApi, paths, reasonProblem } from '../src/api/work';
import { createMockWorkApi } from '../src/api/workMock';
import { paymentAmount } from '../src/work/format';
import type { Http } from '../src/api/http';

function fakeHttp() {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const reply = (method: string) => async (path: string, body?: unknown) => {
    calls.push({ method, path, body });
    if (path.includes('/problems')) return { problem: { id: 'p1' } };
    if (path.includes('/quotations/')) return { quotation: { id: 'q1' } };
    if (path.includes('/work/orders/')) return { order: { id: 'o1' } };
    return {};
  };
  const http = {
    get: reply('GET'), post: reply('POST'), put: reply('PUT'), patch: reply('PATCH'), del: reply('DELETE'), upload: reply('UPLOAD'),
    authHeader: async () => ({ Authorization: 'Bearer t' }),
  } as unknown as Http;
  const downloads: { url: string; name: string }[] = [];
  const api = createWorkApi({
    http,
    baseUrl: 'https://api.example.test/api/v1',
    downloadPdf: async (url, _h, name) => { downloads.push({ url, name }); return 'file:///x.pdf'; },
  });
  return { api, calls, downloads };
}

describe('paths', () => {
  test('lists are cursor pages with the panel filters', () => {
    expect(paths.inbox({})).toBe('/staff/tasks/inbox?state=all');
    expect(paths.inbox({ unread: true, cursor: 'abc' })).toBe('/staff/tasks/inbox?state=unread&cursor=abc');
    expect(paths.problems({ tab: 'mine', q: '  courier ' })).toBe('/staff/problems?tab=mine&q=courier');
    expect(paths.quotations({ tab: 'approval', cursor: 'c1' })).toBe('/staff/sales/quotations?status=approval&cursor=c1');
    expect(paths.payments()).toBe('/payment-requests?status=submitted');
    expect(paths.bankTransfers('n')).toBe('/staff/bank-transfers?status=pending&cursor=n');
    expect(paths.bankTransfers(null, 'confirmed')).toBe('/staff/bank-transfers?status=confirmed');
    expect(paths.overview()).toBe('/staff/tasks/overview');
    expect(paths.overview('accounts')).toBe('/staff/tasks/overview?team=accounts');
  });

  test('search words are trimmed, capped and encoded; empty ones dropped', () => {
    expect(paths.problems({ tab: 'all', q: '   ' })).toBe('/staff/problems?tab=all');
    expect(paths.quotations({ tab: 'open', q: 'a&b' })).toBe('/staff/sales/quotations?status=open&q=a%26b');
    expect(paths.problems({ tab: 'all', q: 'x'.repeat(100) })).toContain(`q=${'x'.repeat(60)}`);
    expect(paths.parcel('o/1', 's 2')).toBe('/staff/work/orders/o%2F1/parcels/s%202');
  });
});

describe('decisions send what the server checks, and no money', () => {
  test('payment approve carries rev; below margin says so explicitly; decline carries the reason', async () => {
    const { api, calls } = fakeHttp();
    await api.decidePayment({ id: 'pr1', rev: 3 }, { action: 'approve', note: '' });
    await api.decidePayment({ id: 'pr2', rev: 1 }, { action: 'approve', note: '', acceptBelowMargin: true });
    await api.decidePayment({ id: 'pr3', rev: 5 }, { action: 'decline', note: '  wrong supplier ' });
    expect(calls).toEqual([
      { method: 'POST', path: '/payment-requests/pr1/approve', body: { note: '', rev: 3 } },
      { method: 'POST', path: '/payment-requests/pr2/approve', body: { note: '', rev: 1, acceptBelowMargin: true } },
      { method: 'POST', path: '/payment-requests/pr3/decline', body: { note: 'wrong supplier' } },
    ]);
  });

  test('bank transfer confirm sends nothing to trust; reject sends the reason', async () => {
    const { api, calls } = fakeHttp();
    await api.confirmTransfer('bt1');
    await api.rejectTransfer('bt1', ' not in statement ');
    expect(calls).toEqual([
      { method: 'POST', path: '/staff/bank-transfers/bt1/confirm', body: {} },
      { method: 'POST', path: '/staff/bank-transfers/bt1/reject', body: { note: 'not in statement' } },
    ]);
  });

  test('discount decision carries the priceKey on screen; empty note left out', async () => {
    const { api, calls } = fakeHttp();
    await api.decideDiscount('q1', { decision: 'approve', note: ' ', priceKey: 'k9' });
    await api.decideDiscount('q1', { decision: 'reject', note: 'Too low', priceKey: null });
    expect(calls.map((c) => c.body)).toEqual([{ decision: 'approve', priceKey: 'k9' }, { decision: 'reject', note: 'Too low' }]);
    expect(calls[0].path).toBe('/staff/sales/quotations/q1/approval/decide');
  });

  test('parcel writes carry the step count / previous date the screen saw', async () => {
    const { api, calls } = fakeHttp();
    await api.addParcelStep('o1', 's1', { status: 'in_transit', note: '', expectedSteps: 2 });
    await api.addParcelStep('o1', 's1', { status: 'out_for_delivery', note: ' Pune hub ', expectedSteps: 3 });
    await api.setParcelEta('o1', 's1', { date: '2026-12-04', previousDate: null });
    await api.markDelivered('o1', 's1');
    expect(calls).toEqual([
      { method: 'POST', path: '/staff/work/orders/o1/parcels/s1/steps', body: { status: 'in_transit', expectedSteps: 2 } },
      { method: 'POST', path: '/staff/work/orders/o1/parcels/s1/steps', body: { status: 'out_for_delivery', expectedSteps: 3, note: 'Pune hub' } },
      { method: 'PUT', path: '/staff/work/orders/o1/parcels/s1/eta', body: { date: '2026-12-04', previousDate: null } },
      { method: 'POST', path: '/staff/work/orders/o1/delivered', body: { shipmentId: 's1' } },
    ]);
  });

  test('problems: create carries the client id (a retry is stored once); text is trimmed', async () => {
    const { api, calls } = fakeHttp();
    await api.createProblem({ title: ' Late courier ', description: ' twice ', clientId: 'ws-abc12345' });
    await api.addAttempt('p1', { text: ' called hub ', outcome: 'partly' });
    await api.resolveProblem('p1', ' new link ');
    await api.reopenProblem('p1');
    expect(calls.map((c) => [c.path, c.body])).toEqual([
      ['/staff/problems', { title: 'Late courier', description: 'twice', clientId: 'ws-abc12345' }],
      ['/staff/problems/p1/attempts', { text: 'called hub', outcome: 'partly' }],
      ['/staff/problems/p1/resolve', { resolution: 'new link' }],
      ['/staff/problems/p1/reopen', {}],
    ]);
  });

  test('inbox: one line read, or every line up to the newest shown', async () => {
    const { api, calls } = fakeHttp();
    await api.inboxRead('n1');
    await api.inboxReadAll('n9');
    expect(calls).toEqual([
      { method: 'PATCH', path: '/staff/tasks/inbox/n1', body: { state: 'read' } },
      { method: 'POST', path: '/staff/tasks/inbox/read-all', body: { upTo: 'n9' } },
    ]);
  });

  test('quotation PDF downloads from the API host with a safe file name', async () => {
    const { api, downloads } = fakeHttp();
    await expect(api.quotationPdf({ id: 'q1', number: 'Q-2026/311' })).resolves.toBe('file:///x.pdf');
    expect(downloads).toEqual([{ url: 'https://api.example.test/api/v1/staff/sales/quotations/q1/pdf', name: 'Q-2026-311.pdf' }]);
  });
});

test('clientId matches the server pattern and differs each time', () => {
  const a = clientId();
  expect(a).toMatch(/^[\w-]{8,64}$/);
  expect(clientId()).not.toBe(a);
});

test('reasonProblem: 3+ characters after trimming', () => {
  expect(reasonProblem('  ab ')).toMatch(/at least 3/);
  expect(reasonProblem('abc')).toBeNull();
});

test('paymentAmount prints the server figure; a foreign bill shows its own currency', () => {
  expect(paymentAmount({ amount: 38250 })).toBe('₹38,250');
  expect(paymentAmount({ amount: 0, rupeesPending: true, currency: 'USD', foreignAmount: 1200 })).toBe('USD 1,200');
  expect(paymentAmount({ amount: 500, rupeesPending: false, currency: 'USD', foreignAmount: 6 })).toBe('₹500');
});

describe('problem photos and files', () => {
  // Node's FormData stringifies React Native's { uri } file part, so read what was appended.
  const parts = async (run: () => Promise<unknown>) => {
    const append = jest.spyOn(FormData.prototype, 'append');
    await run();
    const out = append.mock.calls.map((c) => [...c]) as unknown as [string, { type: string; name: string } | string][];
    append.mockRestore();
    return out;
  };
  const photo = { uri: 'file:///shot.jpg', mimeType: 'image/jpeg' };
  const pdf = { uri: 'file:///bill.pdf', mimeType: 'application/pdf', name: 'bill.pdf' };

  test('files go to /files as the multipart `files` field, id encoded', async () => {
    const { api, calls } = fakeHttp();
    const sent = await parts(() => api.addProblemFiles('p/1', [photo, pdf]));
    expect(calls.map((c) => [c.method, c.path])).toEqual([['UPLOAD', '/staff/problems/p%2F1/files']]);
    expect(sent.map(([field]) => field)).toEqual(['files', 'files']);
    expect(sent[1][1]).toMatchObject({ type: 'application/pdf', name: 'bill.pdf' });
  });

  test('a new problem with files is one multipart save with its client id', async () => {
    const { api, calls } = fakeHttp();
    const sent = await parts(() => api.createProblem({ title: ' Late ', description: '', clientId: 'form-1', files: [photo] }));
    expect(calls.map((c) => [c.method, c.path])).toEqual([['UPLOAD', '/staff/problems']]);
    expect(sent.slice(0, 3)).toEqual([['title', 'Late'], ['description', ''], ['clientId', 'form-1']]);
    expect(sent[3][0]).toBe('files');
  });

  test('editing sends the trimmed words; removing names the stored file', async () => {
    const { api, calls } = fakeHttp();
    await api.updateProblem('p1', { title: ' New ', description: ' text ' });
    await api.removeProblemFile('p1', '/api/v1/staff/problems/p1/files/ab%20c.pdf?x=1');
    expect(calls.map((c) => [c.method, c.path])).toEqual([['PATCH', '/staff/problems/p1'], ['DELETE', '/staff/problems/p1/files/ab%20c.pdf']]);
    expect(calls[0].body).toEqual({ title: 'New', description: 'text' });
  });

  test('demo: a file more than the limit is refused and nothing changes', async () => {
    const api = createMockWorkApi();
    const p = await api.createProblem({ title: 'Demo', description: '', clientId: 'form-2', files: [photo] });
    await expect(api.addProblemFiles(p.id, Array.from({ length: 20 }, () => pdf))).rejects.toMatchObject({ status: 400 });
    expect((await api.problem(p.id)).files).toHaveLength(1);
    expect((await api.removeProblemFile(p.id, photo.uri)).files).toHaveLength(0);
  });
});
