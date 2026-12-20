/**
 * Demo data for Lessons and Training (EXPO_PUBLIC_WS_MOCK=1): made up, in
 * memory, nothing sent anywhere. The demo "marks" a test with fixed answers.
 */
import { ApiError } from './http';
import type { Assignment, Attempt, LearnApi, Lesson, Path, PathSummary } from './learn';
import { mockMe } from './mock';

const wait = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

export function createMockLearnApi(): LearnApi {
  const me = mockMe();
  const head = !!me.staff?.isHead;
  const team = me.staff?.team ?? 'sales';
  const teamLabel = me.staff?.teamLabel ?? 'GTM';
  const base = { audience: team, audienceLabel: teamLabel, owner: { id: 'u-head', name: 'Demo Head' }, createdByName: 'Demo Head', lastCheckedByName: 'Demo Head', rev: 1, can: { edit: head, manage: head } };
  let lessons: Lesson[] = [
    {
      ...base, id: 'l1', title: 'How to raise a quotation', topic: 'GTM lead', createdAt: ago(24 * 60), updatedAt: ago(24 * 10), lastCheckedAt: ago(24 * 10),
      stale: false, fileKinds: ['pdf', 'video'], fileCount: 2, doneAt: ago(24 * 5),
      body: '<p>Open <strong>New quotation</strong>, pick the customer, add the items.</p><ul><li>Check the vehicle first</li><li>Ask for a discount only with a reason</li></ul>',
      files: [
        { name: 'Quotation checklist.pdf', kind: 'pdf', size: 420_000, mime: 'application/pdf', fileName: 'checklist.pdf', byName: 'Demo Head', at: ago(24 * 10) },
        { name: 'Walkthrough.mp4', kind: 'video', size: 48_000_000, mime: 'video/mp4', fileName: 'walk.mp4', byName: 'Demo Head', at: ago(24 * 10) },
      ],
    },
    {
      ...base, id: 'l2', title: 'Handling an out-of-stock call', topic: '', createdAt: ago(24 * 200), updatedAt: ago(24 * 120), lastCheckedAt: ago(24 * 120),
      stale: true, fileKinds: [], fileCount: 0, doneAt: null, body: 'Call the customer the same day. Offer to wait or a refund; never promise a date you do not have.', files: [],
    },
  ];
  const attempt: Attempt = {
    id: 'at1', number: 1, status: 'graded', score: 50, passed: false, submittedAt: ago(30), toReview: ['Handling an out-of-stock call'],
    questions: [
      { id: 'q1', type: 'choice', text: 'When do you call an out-of-stock customer?', options: ['Same day', 'Next week'], correct: 0, answer: 1, right: false },
      { id: 'q2', type: 'written', text: 'What do you check before quoting?', options: [], correct: null, answer: 'The vehicle', right: true },
    ],
  };
  let mine: Assignment = {
    id: 'a1', pathTitle: 'GTM basics', team, teamLabel, user: { id: 'u-me', name: me.name }, buddy: { id: 'u2', name: 'Asha Pillai' },
    status: 'learning', lessonsDone: 2, lessonsTotal: 2, signedOffByName: '', signedOffAt: null, createdAt: ago(24 * 6),
    items: [
      { stage: 'day1', lessonId: 'l1', title: 'How to raise a quotation', available: true, done: true },
      { stage: 'week1', lessonId: 'l2', title: 'Handling an out-of-stock call', available: true, done: true },
    ],
    passMark: 80, attemptsUsed: 1, attemptsAllowed: 3, attempts: [attempt], openAttempt: null,
    can: { startTest: true, mark: false, allowRetry: false, signOff: false, cancel: false },
  };
  let theirs: Assignment = {
    ...mine, id: 'a2', user: { id: 'u3', name: 'Imran Sheikh' }, buddy: { id: 'u-me', name: me.name }, status: 'marking', attemptsUsed: 1,
    attempts: [{
      id: 'at2', number: 1, status: 'marking', score: null, passed: null, submittedAt: ago(3), toReview: [],
      questions: [
        { id: 'q1', type: 'choice', text: 'When do you call an out-of-stock customer?', options: ['Same day', 'Next week'], correct: 0, answer: 0, right: true },
        { id: 'q2', type: 'written', text: 'What do you check before quoting?', options: [], correct: null, answer: 'Vehicle, year and variant.', right: null },
      ],
    }],
    openAttempt: null, can: { startTest: false, mark: head, allowRetry: false, signOff: false, cancel: head },
  };
  let paths: PathSummary[] = [
    { id: 'p1', title: 'GTM basics', team, teamLabel, rev: 3, lessonCount: 2, questionCount: 2, createdByName: 'Demo Head', createdAt: ago(24 * 90) },
    { id: 'p2', title: 'Returns for sellers (draft)', team, teamLabel, rev: 1, lessonCount: 1, questionCount: 0, createdByName: 'Demo Head', createdAt: ago(24 * 9) },
  ];
  // The full trainings behind the list (lessons in order + test questions).
  const full = new Map<string, Path>([
    ['p1', { ...paths[0], items: [{ stage: 'day1', lessonId: 'l1', title: 'How to raise a quotation' }, { stage: 'week1', lessonId: 'l2', title: 'Handling an out-of-stock call' }],
      questions: [
        { id: 'q1', type: 'choice', text: 'When do you call an out-of-stock customer?', options: ['Same day', 'Next week'], correct: 0, lessonId: 'l2' },
        { id: 'q2', type: 'written', text: 'What do you check before quoting?', options: [], correct: null, lessonId: '' },
      ] }],
    ['p2', { ...paths[1], items: [{ stage: 'day1', lessonId: 'l1', title: 'How to raise a quotation' }], questions: [] }],
  ]);
  const summary = (p: Path): PathSummary => ({ id: p.id, title: p.title, team: p.team, teamLabel: p.teamLabel, rev: p.rev, lessonCount: p.items.length, questionCount: p.questions.length, createdByName: p.createdByName, createdAt: p.createdAt });
  const one = (id: string) => {
    const a = id === mine.id ? mine : id === theirs.id ? theirs : null;
    if (!a) throw new ApiError('This training isn’t available.', 404);
    return a;
  };

  const find = (id: string) => {
    const l = lessons.find((x) => x.id === id);
    if (!l) throw new ApiError('This lesson isn’t available.', 404);
    return l;
  };
  const editable = (id: string) => {
    const l = find(id);
    if (!l.can.edit) throw new ApiError('Only the lesson’s owner, the team head or an admin can change it.', 403);
    return l;
  };
  const put = (next: Lesson) => { lessons = lessons.map((l) => (l.id === next.id ? next : l)); return next; };
  const people = [
    { id: 'u-me', name: me.name, team, isAdmin: false }, { id: 'u2', name: 'Asha Pillai', team, isAdmin: false },
    { id: 'u3', name: 'Imran Sheikh', team, isAdmin: false }, { id: 'u8', name: 'Meera Nair', team: 'accounts', isAdmin: false },
  ];
  let fileSeq = 0;

  return {
    async createLesson(body) {
      await wait(400);
      if (!head) throw new ApiError('Heads can post to their own team or the whole company.', 403);
      if (!body.title.trim()) throw new ApiError('Give the lesson a title.', 400);
      if (body.audience !== team) throw new ApiError('Heads can post to their own team or the whole company.', 403);
      const owner = people.find((p) => p.id === body.ownerId) ?? { id: 'u-me', name: me.name };
      const l: Lesson = {
        ...base, id: `l-new-${lessons.length + 1}`, title: body.title.trim(), topic: body.topic.trim(), owner: { id: owner.id, name: owner.name },
        createdByName: me.name, createdAt: ago(0), updatedAt: ago(0), lastCheckedAt: ago(0), lastCheckedByName: me.name,
        stale: false, rev: 0, fileKinds: [], fileCount: 0, doneAt: null, body: body.body, files: [],
      };
      lessons = [l, ...lessons];
      return l;
    },
    async updateLesson(id, c) {
      await wait(400);
      const l = editable(id);
      if (c.rev !== l.rev) throw new ApiError('Someone else changed this lesson. Reload and try again.', 409);
      if (!c.title.trim()) throw new ApiError('Give the lesson a title.', 400);
      const owner = c.ownerId ? people.find((p) => p.id === c.ownerId) : null;
      return put({
        ...l, rev: l.rev + 1, title: c.title.trim(), topic: c.topic.trim(), updatedAt: ago(0),
        ...(c.body !== undefined ? { body: c.body } : {}),
        ...(owner ? { owner: { id: owner.id, name: owner.name } } : {}),
      });
    },
    async lessonUploadTarget(id, file) {
      await wait();
      editable(id);
      if (!file.contentType) throw new ApiError('Add a video (MP4, MOV, WebM), PDF, PowerPoint, Word, Excel or photo.', 400);
      fileSeq += 1;
      const ext = file.contentType === 'application/pdf' ? 'pdf' : file.contentType.startsWith('video/') ? 'mp4' : 'jpg';
      return { uploadUrl: 'https://example.test/demo-upload', key: `demo/${id}/file-${fileSeq}.${ext}`, contentType: file.contentType, demo: true };
    },
    async attachLessonFile(id, file) {
      await wait();
      const l = editable(id);
      const ext = file.key.split('.').pop() ?? '';
      const kind = ext === 'pdf' ? 'pdf' as const : ext === 'mp4' ? 'video' as const : 'image' as const;
      const files = [...(l.files ?? []), { name: file.name, kind, size: 250_000, mime: '', fileName: file.key.split('/').pop() ?? file.key, byName: me.name, at: ago(0) }];
      return put({ ...l, files, fileCount: files.length, fileKinds: [...new Set(files.map((f) => f.kind))] });
    },
    async removeLessonFile(id, fileName) {
      await wait();
      const l = editable(id);
      const files = (l.files ?? []).filter((f) => f.fileName !== fileName);
      return put({ ...l, files, fileCount: files.length, fileKinds: [...new Set(files.map((f) => f.kind))] });
    },
    async lessonMeta() {
      await wait();
      return {
        sections: [{ key: 'company', label: 'Whole company' }, { key: team, label: teamLabel }], postTo: head ? [{ key: team, label: teamLabel }] : [],
        people,
        staleDays: 90,
      };
    },
    async lessons({ section, q }) {
      await wait();
      const words = (q ?? '').trim().toLowerCase();
      return {
        lessons: lessons.filter((l) => (!section || l.audience === section) && (!words || l.title.toLowerCase().includes(words))).map(({ body: _b, files: _f, ...row }) => row),
        nextCursor: null,
      };
    },
    async lesson(id) {
      await wait();
      const l = lessons.find((x) => x.id === id);
      if (!l) throw new ApiError('This lesson isn’t available.', 404);
      return l;
    },
    async setLessonDone(id, done) {
      await wait();
      lessons = lessons.map((l) => (l.id === id ? { ...l, doneAt: done ? ago(0) : null } : l));
      return lessons.find((l) => l.id === id)!;
    },
    async markLessonChecked(id) {
      await wait();
      lessons = lessons.map((l) => (l.id === id ? { ...l, stale: false, lastCheckedAt: ago(0), lastCheckedByName: me.name } : l));
      return lessons.find((l) => l.id === id)!;
    },
    async removeLesson(id) { await wait(); lessons = lessons.filter((l) => l.id !== id); },
    async lessonProgress() {
      await wait();
      return [{ id: 'u2', name: 'Asha Pillai', teamLabel, doneAt: ago(24 * 3) }, { id: 'u3', name: 'Imran Sheikh', teamLabel, doneAt: null }];
    },
    async lessonFileLink() { await wait(); return 'https://example.test/demo-lesson-file'; },

    async trainingMeta() { await wait(); return { teams: head ? [{ key: team, label: teamLabel }] : [], passMark: 80, attemptsAllowed: 3 }; },
    async assignments(view) {
      await wait();
      const rows = view === 'mine' ? [mine] : view === 'buddy' ? [theirs] : head ? [mine, theirs] : [];
      if (view === 'team' && !head) throw new ApiError('Only a team head can see the team’s training.', 403);
      return { assignments: rows, nextCursor: null };
    },
    async assignment(id) { await wait(); return one(id); },
    async startTest(id) {
      await wait();
      const a = one(id);
      if (!a.can.startTest) throw new ApiError('The test cannot be started right now.', 409);
      const open = {
        id: `at${Date.now()}`, number: (a.attemptsUsed ?? 0) + 1,
        questions: [
          { id: 'q1', type: 'choice' as const, text: 'When do you call an out-of-stock customer?', options: ['Same day', 'Next week'] },
          { id: 'q2', type: 'written' as const, text: 'What do you check before quoting?', options: [] },
        ],
      };
      mine = { ...mine, openAttempt: open, can: { ...mine.can, startTest: false } };
      return open;
    },
    async submitTest(id, attemptId) {
      await wait();
      const a = one(id);
      if (a.openAttempt?.id !== attemptId) throw new ApiError('This attempt was already handed in.', 409);
      mine = {
        ...mine, status: 'marking', openAttempt: null, attemptsUsed: (mine.attemptsUsed ?? 0) + 1,
        attempts: [...mine.attempts, { id: attemptId, number: a.openAttempt.number, status: 'marking', score: null, passed: null, submittedAt: ago(0), toReview: [] }],
      };
      return mine;
    },
    async markTest(id, attemptId, marks) {
      await wait();
      const a = one(id);
      const right = Object.values(marks).every(Boolean);
      theirs = {
        ...a, status: right ? 'ready_for_signoff' : 'learning',
        attempts: a.attempts.map((t) => (t.id === attemptId
          ? { ...t, status: 'graded' as const, score: right ? 100 : 50, passed: right, markedByName: me.name, questions: t.questions?.map((q) => (q.right === null ? { ...q, right: marks[q.id] === true } : q)) }
          : t)),
        can: { ...a.can, mark: false, signOff: right && head, allowRetry: false },
      };
      return theirs;
    },
    async assignmentAction(id, action) {
      await wait();
      const a = one(id);
      const next: Assignment = action === 'sign-off'
        ? { ...a, status: 'signed_off', signedOffByName: me.name, signedOffAt: ago(0), can: { startTest: false, mark: false, allowRetry: false, signOff: false, cancel: false } }
        : action === 'cancel'
          ? { ...a, status: 'cancelled', can: { startTest: false, mark: false, allowRetry: false, signOff: false, cancel: false } }
          : { ...a, status: 'learning', can: { ...a.can, allowRetry: false } };
      if (id === mine.id) mine = next; else theirs = next;
      return next;
    },
    async paths() {
      await wait();
      if (!head) throw new ApiError('Only a team head can set up training.', 403);
      return { paths, nextCursor: null };
    },
    async assignPath(pathId, userId, buddyId) {
      await wait();
      if (userId === buddyId) throw new ApiError('The buddy must be someone else.', 400);
      const p = paths.find((x) => x.id === pathId);
      if (!p) throw new ApiError('This training isn’t available.', 404);
      theirs = { ...theirs, pathTitle: p.title, status: 'learning', attempts: [], lessonsDone: 0, can: { startTest: false, mark: false, allowRetry: false, signOff: false, cancel: head } };
      return theirs;
    },
    async path(id) {
      await wait();
      const p = full.get(id);
      if (!p || !head) throw new ApiError('Training not found.', 404);
      return p;
    },
    async lessonOptions() {
      await wait();
      if (!head) throw new ApiError('You can only set up your own team’s training.', 403);
      return lessons.map((l) => ({ id: l.id, title: l.title }));
    },
    async savePath(draft, id) {
      await wait(400);
      if (!head) throw new ApiError('You can only set up your own team’s training.', 403);
      if (!draft.title.trim()) throw new ApiError('Give the training a job title.', 400);
      const prev = id ? full.get(id) : undefined;
      if (id && !prev) throw new ApiError('Training not found.', 404);
      if (prev && draft.rev !== prev.rev) throw new ApiError('Someone else changed this training. Reload and try again.', 409);
      const next: Path = {
        id: id ?? `p${Date.now()}`, title: draft.title.trim(), team: prev?.team ?? draft.team ?? team, teamLabel, rev: (prev?.rev ?? -1) + 1,
        lessonCount: draft.items.length, questionCount: draft.questions.length, createdByName: prev?.createdByName ?? me.name, createdAt: prev?.createdAt ?? new Date().toISOString(),
        items: draft.items, questions: draft.questions.map((q, i) => ({ ...q, id: q.id ?? `q-${Date.now()}-${i}` })),
      };
      full.set(next.id, next);
      paths = prev ? paths.map((x) => (x.id === next.id ? summary(next) : x)) : [summary(next), ...paths];
      return next;
    },
    async archivePath(id) {
      await wait();
      if (!full.has(id)) throw new ApiError('Training not found.', 404);
      full.delete(id);
      paths = paths.filter((x) => x.id !== id);
    },
  };
}
