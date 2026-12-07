import { attemptLine, attemptsLeft, blankCount, buddiesFor, formatSize, handInQuestion, learnersFor, lessonFileVerb, marksComplete, pathReady, toMarkQuestions, trainingStatus } from '../src/lib/learn';
import { createLearnApi, type Attempt, type OpenQuestion } from '../src/api/learn';
import type { Http } from '../src/api/http';

const questions: OpenQuestion[] = [
  { id: 'q1', type: 'choice', text: 'Pick', options: ['a', 'b'] },
  { id: 'q2', type: 'written', text: 'Write', options: [] },
];

describe('the test paper', () => {
  test('blanks: nothing picked, or only spaces written', () => {
    expect(blankCount(questions, {})).toBe(2);
    expect(blankCount(questions, { q1: 0, q2: '   ' })).toBe(1);
    expect(blankCount(questions, { q1: 0, q2: 'done' })).toBe(0);
  });
  test('the hand-in question warns about blanks and names the attempt', () => {
    expect(handInQuestion(questions, { q1: 1 }, 2)).toBe('1 left blank will count as wrong. Hand in your test? This uses attempt 2.');
    expect(handInQuestion(questions, { q1: 1, q2: 'x' }, 1)).toBe('Hand in your test? This uses attempt 1.');
  });
  test('attempts left only when the server said both numbers', () => {
    expect(attemptsLeft({ attemptsAllowed: 3, attemptsUsed: 1 })).toBe(2);
    expect(attemptsLeft({ attemptsAllowed: 3 })).toBeNull();
  });
});

describe('marking', () => {
  const attempt: Attempt = {
    id: 'a', number: 1, status: 'marking', score: null, passed: null, submittedAt: '', toReview: [],
    questions: [
      { id: 'q1', type: 'choice', text: 'Pick', options: ['a', 'b'], correct: 0, answer: 0, right: true },
      { id: 'q2', type: 'written', text: 'Write', options: [], correct: null, answer: 'x', right: null },
    ],
  };
  test('only the written answers the server has not marked', () => {
    expect(toMarkQuestions(attempt).map((q) => q.id)).toEqual(['q2']);
    expect(marksComplete(attempt, {})).toBe(false);
    expect(marksComplete(attempt, { q2: false })).toBe(true);
  });
  test('the result line uses the server\'s score', () => {
    expect(attemptLine(attempt, 80)).toBe('Attempt 1: waiting for marking');
    expect(attemptLine({ ...attempt, status: 'graded', score: 90, passed: true }, 80)).toBe('Attempt 1: 90% (passed)');
    expect(attemptLine({ ...attempt, status: 'graded', score: 50, passed: false }, 80)).toBe('Attempt 1: 50% (needs 80%)');
  });
});

describe('assigning', () => {
  const people = [
    { id: '1', name: 'A', team: 'sales', isAdmin: false }, { id: '2', name: 'B', team: 'accounts', isAdmin: false }, { id: '3', name: 'C', team: null, isAdmin: true },
  ];
  test('the learner is on the training\'s team; the buddy is anyone else', () => {
    expect(learnersFor(people, 'sales').map((p) => p.id)).toEqual(['1']);
    expect(buddiesFor(people, '1').map((p) => p.id)).toEqual(['2', '3']);
  });
  test('a training needs a lesson and a question first', () => {
    expect(pathReady({ lessonCount: 1, questionCount: 0 })).toBe(false);
    expect(pathReady({ lessonCount: 0, questionCount: 3 })).toBe(false);
    expect(pathReady({ lessonCount: 2, questionCount: 3 })).toBe(true);
  });
});

test('labels', () => {
  expect(trainingStatus('signed_off')).toEqual({ label: 'Trained and signed off', tone: 'ok' });
  expect(trainingStatus('something_new')).toEqual({ label: 'something_new', tone: 'grey' });
  expect([lessonFileVerb('video'), lessonFileVerb('pdf'), lessonFileVerb('image'), lessonFileVerb('slides')]).toEqual(['Play', 'Open', 'Open', 'Download']);
  expect([formatSize(500), formatSize(5 * 1024 * 1024), formatSize(2.5 * 1024 ** 3)]).toEqual(['1 KB', '5 MB', '2.5 GB']);
});

test('requests match RV web\'s', async () => {
  const calls: [string, string, unknown][] = [];
  const rec = (method: string) => async (path: string, body?: unknown) => { calls.push([method, path, body]); return { lesson: {}, assignment: {}, attempt: {}, url: 'u', people: [] }; };
  const http = { get: rec('GET'), post: rec('POST'), put: rec('PUT'), del: rec('DELETE') } as unknown as Http;
  const api = createLearnApi(http);
  await api.lessons({ section: 'sales', q: ' seat cover ', cursor: 'c1' });
  await api.lessons({});
  await api.setLessonDone('l1', true);
  await api.lessonFileLink('l1', 'a b.pdf');
  await api.assignments('team', null);
  await api.submitTest('a1', 'at1', { q1: 0, q2: 'x' });
  await api.markTest('a1', 'at1', { q2: true });
  await api.assignmentAction('a1', 'sign-off');
  await api.assignPath('p1', 'u1', 'u2');
  expect(calls).toEqual([
    ['GET', '/staff/lessons?section=sales&q=seat%20cover&cursor=c1', undefined],
    ['GET', '/staff/lessons', undefined],
    ['PUT', '/staff/lessons/l1/done', { done: true }],
    ['GET', '/staff/lessons/l1/files/a%20b.pdf', undefined],
    ['GET', '/staff/training/assignments?view=team', undefined],
    ['POST', '/staff/training/assignments/a1/test/submit', { attemptId: 'at1', answers: { q1: 0, q2: 'x' } }],
    ['POST', '/staff/training/assignments/a1/test/mark', { attemptId: 'at1', marks: { q2: true } }],
    ['POST', '/staff/training/assignments/a1/sign-off', {}],
    ['POST', '/staff/training/paths/p1/assign', { userId: 'u1', buddyId: 'u2' }],
  ]);
});

// ── posting and editing a lesson ─────────────────────────────────────────────

describe('lesson notes: the phone edits only what it can save back unchanged', () => {
  const { linesToRich, notesForEditing } = jest.requireActual('../src/lib/richText') as typeof import('../src/lib/richText');

  test('lines become the HTML RV web’s editor saves', () => {
    expect(linesToRich('')).toBe('');
    expect(linesToRich('\n  \nHello\n\n')).toBe('<p>Hello</p>');
    expect(linesToRich('## Steps\nOpen the order\n\n• Check the car\n- Ask <why> & note it\n1. First\n2. Second\n### After\nDone')).toBe(
      '<h2>Steps</h2><p>Open the order</p><p></p><ul><li><p>Check the car</p></li><li><p>Ask &lt;why&gt; &amp; note it</p></li></ul>'
      + '<ol><li><p>First</p></li><li><p>Second</p></li></ol><h3>After</h3><p>Done</p>',
    );
    expect(linesToRich('3. Third\n4. Fourth')).toBe('<ol start="3"><li><p>Third</p></li><li><p>Fourth</p></li></ol>');
    // Typed markup is text, never HTML.
    expect(linesToRich('<script>alert(1)</script>')).toBe('<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>');
  });

  test('simple notes round-trip exactly', () => {
    for (const html of [
      '<p>One</p><p></p><p>Two &amp; three &lt;ok&gt;</p>',
      '<h2>Title</h2><p>Text</p><ul><li><p>a</p></li><li><p>b</p></li></ul><h3>Sub</h3><ol><li><p>x</p></li><li><p>y</p></li></ol>',
      '<ol start="4"><li><p>four</p></li><li><p>five</p></li></ol>',
    ]) {
      const n = notesForEditing(html);
      expect(n.editable).toBe(true);
      expect(linesToRich(n.text)).toBe(html);
    }
    expect(notesForEditing('<h2>T</h2><ul><li><p>a</p></li></ul>').text).toBe('## T\n• a');
    // Older plain-text notes and empty notes are editable as they are.
    expect(notesForEditing('Call the customer the same day.')).toEqual({ text: 'Call the customer the same day.', editable: true });
    expect(notesForEditing(undefined)).toEqual({ text: '', editable: true });
  });

  test('anything the phone would flatten is NOT editable here', () => {
    for (const html of [
      '<p>Open <strong>New quotation</strong></p>',
      '<p>See <a href="https://example.test">this</a></p>',
      '<p>line one<br>line two</p>',
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><label><input type="checkbox"></label><div><p>x</p></div></li></ul>',
      '<blockquote><p>quote</p></blockquote>',
      '<pre><code>x</code></pre>',
      '<ul><li><p>a</p><ul><li><p>nested</p></li></ul></li></ul>',
      '<ul><li>bare item</li></ul>',
      '<ul><li><p>a</p></li></ul><ul><li><p>b</p></li></ul>', // two lists would merge into one
      '<p>• looks like a bullet</p>', // would come back as a list
      '<p>## not a heading</p>',
      '<p>a&nbsp;b</p>',
      '<p>trailing</p><p></p>',
      '<h1>Big</h1>',
    ]) expect(notesForEditing(html)).toEqual({ text: '', editable: false });
  });
});

describe('lesson form', () => {
  const L = jest.requireActual('../src/lib/learn') as typeof import('../src/lib/learn');
  const lesson = { rev: 4, title: 'T', topic: 'GTM lead', audience: 'sales', owner: { id: 'u1', name: 'A' }, can: { edit: true, manage: false } };

  test('a title and an audience are needed', () => {
    expect(L.lessonDraftProblem({ ...L.EMPTY_LESSON })).toBe('Give the lesson a title.');
    expect(L.lessonDraftProblem({ ...L.EMPTY_LESSON, title: ' x ' })).toBe('Choose who the lesson is for.');
    expect(L.lessonDraftProblem({ ...L.EMPTY_LESSON, title: 'x', audience: 'sales' })).toBe('');
  });

  test('a new lesson sends RV web’s body, the notes as HTML', () => {
    expect(L.newLessonBody({ title: 'How to quote', notes: 'Open it\n• Check', topic: '', audience: 'sales', ownerId: '' }))
      .toEqual({ title: 'How to quote', body: '<p>Open it</p><ul><li><p>Check</p></li></ul>', topic: '', audience: 'sales', ownerId: '' });
  });

  test('an edit carries `rev`; notes go only when editable AND changed; audience / owner only for a manager', () => {
    const simple = { ...lesson, body: '<p>One</p>' };
    const d = L.lessonDraftOf(simple);
    expect(d).toMatchObject({ notes: 'One', notesEditable: true, ownerId: 'u1' });
    expect(L.lessonChanges(simple, { ...d, title: 'T2' })).toEqual({ rev: 4, title: 'T2', topic: 'GTM lead' });
    expect(L.lessonChanges(simple, { ...d, notes: 'One\nTwo' })).toEqual({ rev: 4, title: 'T', topic: 'GTM lead', body: '<p>One</p><p>Two</p>' });
    // Formatted notes: never sent, whatever is in the box.
    const rich = { ...lesson, body: '<p>Open <strong>this</strong></p>' };
    expect(L.lessonDraftOf(rich)).toMatchObject({ notes: '', notesEditable: false });
    expect(L.lessonChanges(rich, { ...L.lessonDraftOf(rich), notes: 'flattened', title: 'T2' })).toEqual({ rev: 4, title: 'T2', topic: 'GTM lead' });
    // Old plain text, untouched: not converted behind anyone's back.
    const plain = { ...lesson, body: 'Call the same day.' };
    expect(L.lessonChanges(plain, L.lessonDraftOf(plain))).not.toHaveProperty('body');
    const manager = { ...simple, can: { edit: true, manage: true } };
    expect(L.lessonChanges(manager, { ...d, audience: 'company', ownerId: 'u9' })).toEqual({ rev: 4, title: 'T', topic: 'GTM lead', audience: 'company', ownerId: 'u9' });
    expect(L.lessonChanges(manager, { ...d, ownerId: '' })).toEqual({ rev: 4, title: 'T', topic: 'GTM lead', audience: 'sales' });
  });

  test('audiences keep the lesson’s current home; owners follow the audience', () => {
    const meta = { postTo: [{ key: 'sales', label: 'GTM' }], sections: [{ key: 'company', label: 'Whole company' }, { key: 'sales', label: 'GTM' }] };
    expect(L.lessonAudiences(meta, '')).toEqual([{ value: 'sales', label: 'GTM' }]);
    expect(L.lessonAudiences(meta, 'company')).toEqual([{ value: 'company', label: 'Whole company' }, { value: 'sales', label: 'GTM' }]);
    const people = [{ id: 'a', name: 'A', team: 'sales', isAdmin: false }, { id: 'b', name: 'B', team: 'accounts', isAdmin: false }, { id: 'c', name: 'C', team: null, isAdmin: true }];
    expect(L.lessonOwners(people, 'sales').map((p) => p.id)).toEqual(['a', 'c']);
    expect(L.lessonOwners(people, 'company')).toHaveLength(3);
  });

  test('requests match RV web’s', async () => {
    const calls: [string, string, unknown][] = [];
    const rec = (method: string) => async (path: string, body?: unknown) => { calls.push([method, path, body]); return { lesson: { id: 'l1' }, uploadUrl: 'https://r2.test/put', key: 'k/file-1.pdf', contentType: 'application/pdf', extra: 'dropped' }; };
    const http = { get: rec('GET'), post: rec('POST'), put: rec('PUT'), patch: rec('PATCH'), del: rec('DELETE') } as unknown as Http;
    const api = createLearnApi(http);
    await api.createLesson({ title: 'x', body: '<p>y</p>', topic: '', audience: 'sales', ownerId: '' });
    await api.updateLesson('l/1', { rev: 4, title: 'x', topic: '' });
    await expect(api.lessonUploadTarget('l1', { contentType: 'application/pdf', size: 1200 })).resolves.toEqual({ uploadUrl: 'https://r2.test/put', key: 'k/file-1.pdf', contentType: 'application/pdf' });
    await api.attachLessonFile('l1', { key: 'k/file-1.pdf', name: 'Checklist.pdf' });
    await api.removeLessonFile('l1', 'file-0123456789abcdef.pdf');
    expect(calls).toEqual([
      ['POST', '/staff/lessons', { title: 'x', body: '<p>y</p>', topic: '', audience: 'sales', ownerId: '' }],
      ['PATCH', '/staff/lessons/l%2F1', { rev: 4, title: 'x', topic: '' }],
      ['POST', '/staff/lessons/l1/upload-target', { contentType: 'application/pdf', size: 1200 }],
      ['POST', '/staff/lessons/l1/files', { key: 'k/file-1.pdf', name: 'Checklist.pdf' }],
      ['DELETE', '/staff/lessons/l1/files/file-0123456789abcdef.pdf', undefined],
    ]);
  });

  test('lesson files: type from the name, RV web’s size limits', () => {
    expect(L.lessonFileType('Deck.PPTX')).toMatch(/presentationml/);
    expect(L.lessonFileType('clip.MOV')).toBe('video/quicktime');
    expect(L.lessonFileType('notes.txt')).toBe('');
    expect(L.lessonFileProblem({ name: 'a.pdf', size: 5_000_000 })).toBe('');
    expect(L.lessonFileProblem({ name: 'a.pdf', size: 101 * 1024 * 1024 })).toMatch(/100 MB/);
    expect(L.lessonFileProblem({ name: 'a.mp4', size: 500 * 1024 * 1024 })).toBe('');
    expect(L.lessonFileProblem({ name: 'a.mp4', size: 3 * 1024 ** 3 })).toMatch(/2 GB/);
    expect(L.lessonFileProblem({ name: 'a.exe', size: 10 })).toMatch(/can't be added/);
    expect(L.lessonFileProblem({ name: 'a.pdf' })).toMatch(/size/);
  });
});

describe('adding a file to a lesson', () => {
  const { addLessonFile, lessonUploadName } = jest.requireActual('../src/files/lessonUpload') as typeof import('../src/files/lessonUpload');
  const signal = new AbortController().signal;
  const pdf = { uri: 'file:///c/Checklist.pdf', mimeType: 'application/pdf', name: 'Checklist.pdf', size: 1200 };

  test('target → PUT with the signed content type → attach; the answer is the server’s lesson', async () => {
    const steps: unknown[] = [];
    const api = {
      lessonUploadTarget: async (id: string, f: unknown) => { steps.push(['target', id, f]); return { uploadUrl: 'https://r2.test/put?sig=1', key: 'lessons/l1/file-1.pdf', contentType: 'application/pdf' }; },
      attachLessonFile: async (id: string, f: unknown) => { steps.push(['attach', id, f]); return { id: 'l1' } as never; },
    };
    const send = jest.fn(async () => ({ status: 200, body: '' }));
    await expect(addLessonFile(api, 'l1', pdf, () => {}, signal, send)).resolves.toEqual({ id: 'l1' });
    expect(send.mock.calls[0].slice(0, 2)).toEqual([pdf, { url: 'https://r2.test/put?sig=1', method: 'PUT', contentType: 'application/pdf' }]);
    expect(steps).toEqual([
      ['target', 'l1', { contentType: 'application/pdf', size: 1200 }],
      ['attach', 'l1', { key: 'lessons/l1/file-1.pdf', name: 'Checklist.pdf' }],
    ]);
  });

  test('a failed upload, a non-https address or a wrong file attaches nothing', async () => {
    const attach = jest.fn();
    const api = (uploadUrl: string) => ({ lessonUploadTarget: async () => ({ uploadUrl, key: 'k.pdf', contentType: 'application/pdf' }), attachLessonFile: attach });
    await expect(addLessonFile(api('https://r2.test/put'), 'l1', pdf, () => {}, signal, async () => ({ status: 403, body: '' }))).rejects.toThrow(/did not upload/);
    await expect(addLessonFile(api('http://r2.test/put'), 'l1', pdf, () => {}, signal, jest.fn())).rejects.toThrow(/misconfigured/);
    await expect(addLessonFile(api('https://r2.test/put'), 'l1', { ...pdf, name: 'virus.exe', mimeType: '' }, () => {}, signal, jest.fn())).rejects.toThrow(/can't be added/);
    await expect(addLessonFile(api('https://r2.test/put'), 'l1', { ...pdf, size: undefined }, () => {}, signal, jest.fn())).rejects.toThrow(/size/);
    expect(attach).not.toHaveBeenCalled();
  });

  test('a shrunk photo is named as the JPEG it is; a video keeps its name', () => {
    expect(lessonUploadName({ uri: 'file:///x', mimeType: 'image/jpeg', name: 'IMG 12.jpg' })).toBe('IMG-12.jpg');
    expect(lessonUploadName({ uri: 'file:///x', mimeType: 'video/quicktime', name: 'Walk through.MOV' })).toBe('Walk through.MOV');
  });
});
