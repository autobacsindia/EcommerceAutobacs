/**
 * Lessons and Training of the RV web staff panel, through its own endpoints
 * (nothing new on the server):
 *
 *   Lessons   POST /staff/lessons { title, body, topic, audience, ownerId }           post a lesson (heads, the admin)
 *             PATCH /staff/lessons/:id { rev, title, topic, body?, audience?, ownerId? } edit it (owner, head, admin)
 *             POST /staff/lessons/:id/upload-target { contentType, size } → a one-time private upload address,
 *             POST /staff/lessons/:id/files { key, name } once the file is there, DELETE /staff/lessons/:id/files/:name
 *             GET /staff/lessons/meta, GET /staff/lessons?section&q&cursor, GET /staff/lessons/:id,
 *             PUT /staff/lessons/:id/done { done }, POST /staff/lessons/:id/checked, DELETE /staff/lessons/:id,
 *             GET /staff/lessons/:id/progress, GET /staff/lessons/:id/files/:name (a short-lived private link)
 *   Training  GET /staff/training/meta, GET /staff/training/assignments?view&cursor, GET /staff/training/assignments/:id,
 *             POST …/assignments/:id/test, …/test/submit { attemptId, answers }, …/test/mark { attemptId, marks },
 *             POST …/assignments/:id/allow-retry | sign-off | cancel,
 *             GET /staff/training/paths?cursor, POST /staff/training/paths/:id/assign { userId, buddyId }
 *   Set up     GET /staff/training/paths/:id, GET /staff/training/lesson-options?team,
 *   training   POST /staff/training/paths { title, team, items, questions },
 *              PATCH /staff/training/paths/:id { rev, title, items, questions } (409 when someone else saved first),
 *              DELETE /staff/training/paths/:id (removed from the list; people on it keep their training)
 *
 * The server decides who may (a lesson's `can`, an assignment's `can`, the
 * teams in training meta). Every write answers with the record as it now is.
 * A test hand-in names its `attemptId` (one attempt is handed in once); a lesson
 * edit carries the lesson's `rev` (409 "Someone else changed this lesson" when it
 * is stale); the other writes carry no version field on RV web either.
 */
import type { Http } from './http';

const enc = encodeURIComponent;

function withQuery(base: string, params: Record<string, string | null | undefined>): string {
  const parts = Object.entries(params).filter(([, v]) => v).map(([k, v]) => `${k}=${enc(String(v))}`);
  return parts.length ? `${base}?${parts.join('&')}` : base;
}

// ── lessons ──────────────────────────────────────────────────────────────────

export type LessonFileKind = 'video' | 'pdf' | 'slides' | 'document' | 'image';
export type LessonFile = { name: string; kind: LessonFileKind; size: number; mime: string; fileName: string; byName: string; at: string | null };
export type Lesson = {
  id: string; title: string; topic: string; audience: string; audienceLabel: string;
  owner: { id: string; name: string };
  createdByName: string; createdAt: string; updatedAt: string; lastCheckedAt: string; lastCheckedByName: string;
  stale: boolean; rev: number; fileKinds: LessonFileKind[]; fileCount: number; doneAt: string | null;
  can: { edit: boolean; manage: boolean };
  body?: string;
  files?: LessonFile[];
};
export type LessonPage = { lessons: Lesson[]; nextCursor: string | null };
export type LessonPerson = { id: string; name: string; team: string | null; isAdmin: boolean };
export type LessonMeta = { sections: { key: string; label: string }[]; postTo: { key: string; label: string }[]; people: LessonPerson[]; staleDays: number };
export type LessonProgressPerson = { id: string; name: string; teamLabel: string; doneAt: string | null };

// ── training ─────────────────────────────────────────────────────────────────

export type TrainingStage = 'day1' | 'week1' | 'month1';
export type TrainingStatus = 'learning' | 'marking' | 'ready_for_signoff' | 'needs_help' | 'signed_off' | 'cancelled';
export type TrainingView = 'mine' | 'buddy' | 'team';
export type TrainingMeta = { teams: { key: string; label: string }[]; passMark: number; attemptsAllowed: number };
export type AssignmentSummary = {
  id: string; pathTitle: string; team: string; teamLabel: string;
  user: { id: string; name: string }; buddy: { id: string; name: string };
  status: TrainingStatus; lessonsDone: number; lessonsTotal: number;
  signedOffByName: string; signedOffAt: string | null; createdAt: string;
};
export type PlanItem = { stage: TrainingStage; lessonId: string; title: string; available: boolean; done: boolean };
export type AttemptQuestion = {
  id: string; type: 'choice' | 'written'; text: string; options: string[]; correct: number | null; answer: number | string | null; right: boolean | null;
};
export type Attempt = {
  id: string; number: number; status: 'marking' | 'graded'; score: number | null; passed: boolean | null; submittedAt: string;
  toReview: string[]; questions?: AttemptQuestion[]; markedByName?: string;
};
export type OpenQuestion = { id: string; type: 'choice' | 'written'; text: string; options: string[] };
export type OpenAttempt = { id: string; number: number; questions: OpenQuestion[] };
export type Assignment = AssignmentSummary & {
  items: PlanItem[]; passMark: number; attemptsUsed?: number; attemptsAllowed?: number; attempts: Attempt[]; openAttempt: OpenAttempt | null;
  can: { startTest: boolean; mark: boolean; allowRetry: boolean; signOff: boolean; cancel: boolean };
};
export type AssignmentPage = { assignments: AssignmentSummary[]; nextCursor: string | null };
export type PathSummary = {
  id: string; title: string; team: string; teamLabel: string; rev: number; lessonCount: number; questionCount: number; createdByName: string; createdAt: string;
};
export type PathPage = { paths: PathSummary[]; nextCursor: string | null };
export type PathItem = { stage: TrainingStage; lessonId: string; title: string };
export type PathQuestion = {
  id?: string; type: 'choice' | 'written'; text: string; options: string[]; correct: number | null; lessonId: string; lessonTitle?: string;
};
export type Path = PathSummary & { items: PathItem[]; questions: PathQuestion[] };
export type PathDraft = { title: string; team?: string; items: PathItem[]; questions: PathQuestion[]; rev?: number };
export type LessonOption = { id: string; title: string };
export type TestAnswers = Record<string, number | string>;
export type AssignmentAction = 'allow-retry' | 'sign-off' | 'cancel';

export type NewLessonBody = { title: string; body: string; topic: string; audience: string; ownerId: string };
export type LessonChanges = { rev: number; title: string; topic: string; body?: string; audience?: string; ownerId?: string };
/** A one-time address in private storage. `demo`: the demo build, where nothing is sent. */
export type LessonUploadTarget = { uploadUrl: string; key: string; contentType: string; demo?: boolean };

export interface LearnApi {
  createLesson(body: NewLessonBody): Promise<Lesson>;
  updateLesson(id: string, changes: LessonChanges): Promise<Lesson>;
  lessonUploadTarget(id: string, file: { contentType: string; size: number }): Promise<LessonUploadTarget>;
  /** After the upload: the server reads the file back from storage and checks it before attaching. */
  attachLessonFile(id: string, file: { key: string; name: string }): Promise<Lesson>;
  removeLessonFile(id: string, fileName: string): Promise<Lesson>;
  lessonMeta(): Promise<LessonMeta>;
  lessons(f: { section?: string; q?: string; cursor?: string | null }): Promise<LessonPage>;
  lesson(id: string): Promise<Lesson>;
  setLessonDone(id: string, done: boolean): Promise<Lesson>;
  markLessonChecked(id: string): Promise<Lesson>;
  removeLesson(id: string): Promise<void>;
  lessonProgress(id: string): Promise<LessonProgressPerson[]>;
  /** A short-lived private link: fetched when it is needed, never kept. */
  lessonFileLink(id: string, fileName: string): Promise<string>;

  trainingMeta(): Promise<TrainingMeta>;
  assignments(view: TrainingView, cursor?: string | null): Promise<AssignmentPage>;
  assignment(id: string): Promise<Assignment>;
  startTest(id: string): Promise<OpenAttempt>;
  submitTest(id: string, attemptId: string, answers: TestAnswers): Promise<Assignment>;
  markTest(id: string, attemptId: string, marks: Record<string, boolean>): Promise<Assignment>;
  assignmentAction(id: string, action: AssignmentAction): Promise<Assignment>;
  paths(cursor?: string | null): Promise<PathPage>;
  assignPath(pathId: string, userId: string, buddyId: string): Promise<Assignment>;
  path(id: string): Promise<Path>;
  lessonOptions(team: string): Promise<LessonOption[]>;
  /** New when `id` is missing (the draft names its team); an edit names the `rev` it started from. */
  savePath(draft: PathDraft, id?: string): Promise<Path>;
  archivePath(id: string): Promise<void>;
}

export function createLearnApi(http: Http): LearnApi {
  const L = '/staff/lessons';
  const T = '/staff/training';
  type One = { lesson: Lesson };
  type OneA = { assignment: Assignment };
  return {
    createLesson: async (body) => (await http.post<One>(L, body)).lesson,
    updateLesson: async (id, changes) => (await http.patch<One>(`${L}/${enc(id)}`, changes)).lesson,
    lessonUploadTarget: async (id, file) => {
      const t = await http.post<LessonUploadTarget>(`${L}/${enc(id)}/upload-target`, file);
      return { uploadUrl: t.uploadUrl, key: t.key, contentType: t.contentType };
    },
    attachLessonFile: async (id, file) => (await http.post<One>(`${L}/${enc(id)}/files`, file)).lesson,
    removeLessonFile: async (id, fileName) => (await http.del<One>(`${L}/${enc(id)}/files/${enc(fileName)}`)).lesson,
    lessonMeta: () => http.get<LessonMeta>(`${L}/meta`),
    lessons: ({ section, q, cursor }) => http.get<LessonPage>(withQuery(L, { section, q: q?.trim(), cursor })),
    lesson: async (id) => (await http.get<One>(`${L}/${enc(id)}`)).lesson,
    setLessonDone: async (id, done) => (await http.put<One>(`${L}/${enc(id)}/done`, { done })).lesson,
    markLessonChecked: async (id) => (await http.post<One>(`${L}/${enc(id)}/checked`, {})).lesson,
    removeLesson: async (id) => { await http.del(`${L}/${enc(id)}`); },
    lessonProgress: async (id) => (await http.get<{ people: LessonProgressPerson[] }>(`${L}/${enc(id)}/progress`)).people,
    lessonFileLink: async (id, fileName) => (await http.get<{ url: string }>(`${L}/${enc(id)}/files/${enc(fileName)}`)).url,

    trainingMeta: () => http.get<TrainingMeta>(`${T}/meta`),
    assignments: (view, cursor) => http.get<AssignmentPage>(withQuery(`${T}/assignments`, { view, cursor })),
    assignment: async (id) => (await http.get<OneA>(`${T}/assignments/${enc(id)}`)).assignment,
    startTest: async (id) => (await http.post<{ attempt: OpenAttempt }>(`${T}/assignments/${enc(id)}/test`, {})).attempt,
    submitTest: async (id, attemptId, answers) => (await http.post<OneA>(`${T}/assignments/${enc(id)}/test/submit`, { attemptId, answers })).assignment,
    markTest: async (id, attemptId, marks) => (await http.post<OneA>(`${T}/assignments/${enc(id)}/test/mark`, { attemptId, marks })).assignment,
    assignmentAction: async (id, action) => (await http.post<OneA>(`${T}/assignments/${enc(id)}/${action}`, {})).assignment,
    paths: (cursor) => http.get<PathPage>(withQuery(`${T}/paths`, { cursor })),
    assignPath: async (pathId, userId, buddyId) => (await http.post<OneA>(`${T}/paths/${enc(pathId)}/assign`, { userId, buddyId })).assignment,
    path: async (id) => (await http.get<{ path: Path }>(`${T}/paths/${enc(id)}`)).path,
    lessonOptions: async (team) => (await http.get<{ lessons: LessonOption[] }>(withQuery(`${T}/lesson-options`, { team }))).lessons ?? [],
    savePath: async (draft, id) => (id
      ? await http.patch<{ path: Path }>(`${T}/paths/${enc(id)}`, draft)
      : await http.post<{ path: Path }>(`${T}/paths`, draft)).path,
    archivePath: async (id) => { await http.del(`${T}/paths/${enc(id)}`); },
  };
}
