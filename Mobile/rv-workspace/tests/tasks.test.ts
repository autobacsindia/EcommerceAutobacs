import { createHttp, type TokenPair, type TokenStore } from '../src/api/http';
import { createTasksApi, fileUrl, type JobDetails, type TaskRow } from '../src/api/tasks';
import { dueLabel, groupTasks, isImage, jobFacts, jobVehicle, photoNote } from '../src/lib/tasks';

const TODAY = '2026-11-29';

function row(id: string, dueOn: string | null, extra: Partial<TaskRow> = {}): TaskRow {
  return {
    id, code: `T-${id}`, title: id, status: 'todo', statusLabel: 'To do', priority: 'normal', priorityLabel: 'Normal',
    dueOn, dueTime: null, overdue: false, dueToday: dueOn === TODAY, danger: false, needsAccept: false,
    assignees: [], createdBy: { id: 'x', name: 'X' }, project: null, checklist: { done: 0, total: 0 }, commentCount: 0,
    bucket: 'open', rev: 1, can: { status: true, comment: true, checklist: true, accept: false, edit: false }, ...extra,
  };
}

describe('groupTasks', () => {
  test('Overdue / Today / Upcoming / No date, server order kept, empty groups dropped', () => {
    const g = groupTasks(
      [row('a', '2026-11-27'), row('b', TODAY), row('c', TODAY, { overdue: true }), row('d', '2026-12-02'), row('e', null), row('f', '2026-11-28')],
      TODAY,
    );
    expect(g.map((x) => [x.key, x.tasks.map((t) => t.id)])).toEqual([
      ['overdue', ['a', 'c', 'f']],
      ['today', ['b']],
      ['upcoming', ['d']],
      ['none', ['e']],
    ]);
  });
  test('the server flag wins: due today at a passed time is overdue', () => {
    expect(groupTasks([row('a', TODAY, { overdue: true, dueTime: '09:00' })], TODAY)[0].key).toBe('overdue');
  });
  test('empty list → no groups', () => {
    expect(groupTasks([], TODAY)).toEqual([]);
  });
});

test('dueLabel', () => {
  expect(dueLabel({ dueOn: null, dueTime: null })).toBe('');
  expect(dueLabel({ dueOn: '2026-12-03', dueTime: null })).toBe('Due Thu 3 Dec');
  expect(dueLabel({ dueOn: '2026-12-03', dueTime: '10:30' })).toBe('Due Thu 3 Dec, 10:30');
});

describe('job card facts', () => {
  const details: JobDetails = {
    template: 'sales',
    templateLabel: 'Sales job',
    order: { id: 'o1', number: 'AB12CD34' },
    custom: [{ label: 'Bay', value: 'Garage 2' }, { label: 'Empty', value: ' ' }],
    values: {
      customerName: 'Sample', vehicleReg: 'KL 07 AB 1234', vehicleModel: 'Hilux', vehicleReceivedOn: '2026-11-29',
      workToDo: 'Seat covers', amountQuoted: 1500000, advancePaid: 500000, conditionNotes: '',
    },
  };
  test('shows the work facts in order, dates formatted, never money', () => {
    const facts = jobFacts(details);
    expect(facts.map((f) => f.label)).toEqual(['Customer', 'Vehicle', 'Registration', 'Received', 'Work to do', 'Order', 'Bay']);
    expect(facts.find((f) => f.label === 'Received')?.value).toBe('Sun 29 Nov');
    expect(JSON.stringify(facts)).not.toMatch(/1500000|500000/);
  });
  test('no details → nothing', () => {
    expect(jobFacts(null)).toEqual([]);
    expect(jobVehicle(null)).toBe('');
  });
  test('vehicle line', () => {
    expect(jobVehicle(details)).toBe('KL 07 AB 1234 · Hilux');
  });
});

test('photoNote and isImage', () => {
  expect(photoNote('before', '')).toBe('Before photo');
  expect(photoNote('after', ' all fitted ')).toBe('After photo — all fitted');
  expect(photoNote('progress', '')).toBe('Work photo');
  expect(isImage({ mime: 'image/jpeg' })).toBe(true);
  expect(isImage({ kind: 'image' })).toBe(true);
  expect(isImage({ mime: 'application/pdf', kind: 'file' })).toBe(false);
});

test('fileUrl puts /api/v1 file paths on the API host', () => {
  expect(fileUrl('https://api.test/api/v1', '/api/v1/staff/tasks/t/files/a.jpg')).toBe('https://api.test/api/v1/staff/tasks/t/files/a.jpg');
  expect(fileUrl('https://api.test/api/v1/', '/api/v1/x')).toBe('https://api.test/api/v1/x');
  expect(fileUrl('https://api.test/api/v1', 'https://cdn.test/x.jpg')).toBe('https://cdn.test/x.jpg');
});

describe('tasks API uses the panel endpoints', () => {
  function harness(reply: (path: string, init: RequestInit) => { status: number; body: unknown }) {
    const saved: TokenPair = { accessToken: 'tok', refreshToken: 'r', signedIn: true };
    const tokens: TokenStore = { load: async () => saved, save: async () => {} };
    const calls: { path: string; method: string; body?: unknown; headers: Record<string, string> }[] = [];
    const fetchFn = (async (url: string, init: RequestInit = {}) => {
      const path = url.replace('https://api.test/api/v1', '');
      calls.push({ path, method: (init.method as string) ?? 'GET', body: init.body, headers: init.headers as Record<string, string> });
      const r = reply(path, init);
      const text = JSON.stringify(r.body);
      return { ok: r.status < 300, status: r.status, text: async () => text } as Response;
    }) as unknown as typeof fetch;
    const http = createHttp({ baseUrl: 'https://api.test/api/v1', fetch: fetchFn, tokens });
    const downloadPdf = jest.fn(async () => 'file:///job.pdf');
    const api = createTasksApi({ http, isWeb: false, baseUrl: 'https://api.test/api/v1', downloadPdf });
    return { api, calls, downloadPdf };
  }

  test('my tasks: mine + open, cursor passed through', async () => {
    const h = harness(() => ({ status: 200, body: { tasks: [], nextCursor: null } }));
    await h.api.myTasks();
    await h.api.myTasks('abc=');
    expect(h.calls.map((c) => c.path)).toEqual(['/staff/tasks?view=mine&state=open', '/staff/tasks?view=mine&state=open&cursor=abc%3D']);
    expect(h.calls[0].headers.Authorization).toBe('Bearer tok');
  });

  test('status change sends the rev the screen saw (server rejects a stale one)', async () => {
    const h = harness(() => ({ status: 200, body: { task: { id: 't1' } } }));
    await h.api.setStatus({ id: 't1', rev: 7 }, 'done');
    expect(h.calls[0]).toMatchObject({ path: '/staff/tasks/t1', method: 'PATCH', body: JSON.stringify({ rev: 7, status: 'done' }) });
  });

  test('a 409 from the server reaches the screen as an error, not a success', async () => {
    const h = harness(() => ({ status: 409, body: { success: false, message: 'Someone changed this task just now.' } }));
    await expect(h.api.setStatus({ id: 't1', rev: 1 }, 'done')).rejects.toMatchObject({ status: 409 });
  });

  test('comment: multipart with the clientId and the photo on `files`', async () => {
    const h = harness(() => ({ status: 201, body: { comment: { id: 'c1' } } }));
    await h.api.addComment('t1', { text: ' hi ', clientId: 'cid-123456', files: [{ uri: 'file:///p.jpg', mimeType: 'image/jpeg' }, { uri: 'file:///q.pdf', mimeType: 'application/pdf', name: 'q.pdf' }] });
    const form = h.calls[0].body as FormData;
    expect(h.calls[0]).toMatchObject({ path: '/staff/tasks/t1/comments', method: 'POST' });
    expect(form.get('text')).toBe('hi');
    expect(form.get('clientId')).toBe('cid-123456');
    expect(form.getAll('files')).toHaveLength(2);
  });

  test('jobs are projects; job card is the job_card slip with the auth header', async () => {
    const h = harness((path) => ({ status: 200, body: path.includes('/updates') ? { updates: [], nextBefore: null } : { projects: [], nextCursor: null } }));
    await h.api.jobs();
    await h.api.jobTasks('p1');
    await h.api.jobUpdates('p1', 'u9');
    expect(h.calls.map((c) => c.path)).toEqual([
      '/staff/tasks/projects?state=active',
      '/staff/tasks?view=project&project=p1&state=open',
      '/staff/tasks/projects/p1/updates?before=u9',
    ]);
    await h.api.jobCardPdf('p1');
    expect(h.downloadPdf).toHaveBeenCalledWith(
      'https://api.test/api/v1/staff/tasks/projects/p1/slip/job_card',
      expect.objectContaining({ Authorization: 'Bearer tok' }),
      'job-card-p1.pdf',
    );
  });

  test('a job update can be words only, or files only', async () => {
    const h = harness(() => ({ status: 201, body: { update: { id: 'u1' } } }));
    await h.api.addJobUpdate('p1', { text: ' Roof rack fitted ', clientId: 'cid-1' });
    await h.api.addJobUpdate('p1', { text: '', clientId: 'cid-2', files: [{ uri: 'file:///a.pdf', mimeType: 'application/pdf', name: 'a.pdf' }] });
    const [words, file] = h.calls.map((c) => c.body as FormData);
    expect([words.get('text'), words.get('files')]).toEqual(['Roof rack fitted', null]);
    expect([file.get('text'), file.getAll('files').length]).toEqual([null, 1]);
  });

  test('editing an update sends the revision and the files that stay; a refusal is an error', async () => {
    const h = harness(() => ({ status: 409, body: { success: false, message: 'Someone changed this update.' } }));
    await expect(h.api.editJobUpdate('p1', { id: 'u1', rev: 3 }, { text: 'x', keep: ['a.jpg'] })).rejects.toMatchObject({ status: 409 });
    expect(h.calls[0]).toMatchObject({ path: '/staff/tasks/projects/p1/updates/u1', method: 'PATCH', body: JSON.stringify({ rev: 3, text: 'x', keep: ['a.jpg'] }) });
  });

  test('task files: added as multipart, removed by their stored name', async () => {
    const h = harness(() => ({ status: 200, body: { task: { id: 't1' } } }));
    await h.api.addFiles('t1', [{ uri: 'file:///a.pdf', mimeType: 'application/pdf', name: 'a.pdf' }]);
    await h.api.removeFile('t1', '/api/v1/staff/tasks/t1/files/ab12%20x.pdf');
    expect(h.calls.map((c) => [c.method, c.path])).toEqual([['POST', '/staff/tasks/t1/files'], ['DELETE', '/staff/tasks/t1/files/ab12%20x.pdf']]);
  });

  test('comments: edit, delete, react, give and resolve use the web’s endpoints', async () => {
    const h = harness(() => ({ status: 200, body: { comment: { id: 'c1' } } }));
    await h.api.editComment('t1', 'c1', 'new');
    await h.api.deleteComment('t1', 'c1');
    await h.api.react('t1', 'c1', '👍', false);
    await h.api.assignComment('t1', 'c1', null);
    await h.api.resolveComment('t1', 'c1', true);
    expect(h.calls.map((c) => [c.method, c.path.replace('/staff/tasks/t1/comments/c1', ''), c.body])).toEqual([
      ['PATCH', '', '{"text":"new"}'], ['DELETE', '', undefined], ['PUT', '/reactions', '{"emoji":"👍","on":false}'],
      ['PUT', '/assignee', '{"userId":null}'], ['PUT', '/resolved', '{"resolved":true}'],
    ]);
  });

  test('a step added again after a lost answer carries the same id', async () => {
    const h = harness(() => ({ status: 200, body: { task: { id: 't1' } } }));
    await h.api.addStep('t1', 'Wash', 'cid-9');
    await h.api.stepToSubtask('t1', 's1', 'cid-10');
    expect(h.calls.map((c) => [c.path, c.body])).toEqual([
      ['/staff/tasks/t1/checklist', '{"text":"Wash","clientId":"cid-9"}'], ['/staff/tasks/t1/checklist/s1/subtask', '{"clientId":"cid-10"}'],
    ]);
  });

  test('approvals, personal and Trash lists ask for exactly that', async () => {
    const h = harness(() => ({ status: 200, body: { tasks: [], nextCursor: null } }));
    await h.api.myTasks(null, { view: 'approvals', scope: 'all' });
    await h.api.myTasks(null, { view: 'personal' });
    await h.api.myTasks(null, { view: 'team', state: 'archived', list: 'l1' });
    // Scope and list belong to their own views only.
    await h.api.myTasks(null, { view: 'mine', scope: 'all', list: 'l1' });
    expect(h.calls.map((c) => c.path.split('?')[1])).toEqual([
      'view=approvals&state=open&scope=all', 'view=personal&state=open', 'view=team&state=archived&list=l1', 'view=mine&state=open',
    ]);
  });
});

describe('week and board helpers', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { weekOf, byDay, boardColumns } = require('../src/lib/tasks') as typeof import('../src/lib/tasks');
  const mk = (id: string, dueOn: string | null, status = 'todo') => ({ id, dueOn, status } as never);
  test('weekOf is Monday–Sunday around the day (IST calendar days)', () => {
    expect(weekOf('2026-12-03')).toEqual(['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
    expect(weekOf('2026-12-06')[0]).toBe('2026-11-30'); // Sunday belongs to the week before
    expect(weekOf('2026-12-07')[0]).toBe('2026-12-07');
  });
  test('byDay keeps every day, drops tasks outside the week or undated', () => {
    const days = weekOf('2026-12-03');
    const g = byDay([mk('a', '2026-12-03'), mk('b', null), mk('c', '2026-12-20'), mk('d', '2026-12-03')], days);
    expect(Object.keys(g)).toHaveLength(7);
    expect(g['2026-12-03'].map((t: { id: string }) => t.id)).toEqual(['a', 'd']);
  });
  test('boardColumns splits open tasks by status and adds done', () => {
    const cols = boardColumns([mk('a', null, 'todo'), mk('b', null, 'in_progress'), mk('c', null, 'waiting')], [mk('d', null, 'done')]);
    expect(cols.map((c) => [c.key, c.tasks.length])).toEqual([['todo', 1], ['in_progress', 1], ['waiting', 1], ['done', 1]]);
  });
});

describe('the list’s search, groups and month words', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { searchFilter, groupTasksBy, monthOutcome, bulkWords } = require('../src/lib/tasks') as typeof import('../src/lib/tasks');
  test('#word asks for a tag, anything else for words', () => {
    expect([searchFilter(' hilux '), searchFilter('#Hilux'), searchFilter('#'), searchFilter('')]).toEqual([{ q: 'hilux' }, { tag: 'hilux' }, {}, {}]);
  });
  test('groups: a shared task sits under each person, empty groups are left out', () => {
    const rows = [row('a', null, { assignees: [{ id: '2', name: 'Zed' }, { id: '1', name: 'Asha' }], priority: 'high' }), row('b', null, { status: 'waiting' })];
    expect(groupTasksBy(rows, 'assignee').map((g) => [g.title, g.tasks.length])).toEqual([['Asha', 1], ['Zed', 1]]);
    expect(groupTasksBy(rows, 'priority').map((g) => g.key)).toEqual(['high', 'normal']);
    expect(groupTasksBy(rows, 'status').map((g) => g.key)).toEqual(['waiting', 'todo']);
  });
  test('month outcome', () => {
    const m = (month: object, bucket = 'open') => monthOutcome({ bucket, month: { late: false, completed: false, overdue: false, ...month } }).text;
    expect([m({ completed: true }, 'done'), m({ completed: true, late: true }, 'done'), m({ overdue: true }), m({ overdue: true }, 'done'), m({})])
      .toEqual(['Done on time', 'Done late', 'Late, still open', 'Done late', 'Not done yet']);
  });
  test('a change to many says what was refused and why', () => {
    expect(bulkWords({ changed: 2, unchanged: 0, failed: 0, results: [] })).toBe('2 changed.');
    expect(bulkWords({ changed: 1, unchanged: 0, failed: 2, results: [{ ok: true }, { ok: false, error: 'Not yours.' }, { ok: false, error: 'Not yours.' }] })).toBe('1 changed. 2 not changed: Not yours.');
    expect(bulkWords({ changed: 0, unchanged: 3, failed: 0, results: [] })).toBe('Already like that.');
  });
});
