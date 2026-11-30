import mongoose from 'mongoose';

/**
 * A piece of work given to one person in the staff panel ("T-1042").
 *
 * Who may give a task to whom, and who sees it, lives in
 * services/staffTaskService.js. In short: the admin gives tasks to anyone, a team
 * head to people in their own team, a member only to themselves.
 *
 *   status    to do → in progress → done   (any order; done can be reopened).
 *             'waiting' is retired (2026-11, like ClickUp): old rows keep it on disk,
 *             read as in progress, and become in progress on their next change.
 *   bucket    'open' | 'done' | 'archived' — which list the task is in. Derived
 *             from status + archive on every write, and the leading key of every
 *             list index, so a list never scans another bucket's rows.
 *   rank      the sort key inside a bucket (see placeOf in the service): the due
 *             day for open tasks ('YYYY-MM-DD', or 'YYYY-MM-DD HH:mm' with a due
 *             time, so a day's untimed tasks sort first; no due day sorts last), and newest-finished-first
 *             for done ones. One key means one index per list serves both buckets.
 *   rev       bumped on every change; an edit names the rev it was made against, so
 *             two people editing at once cannot silently overwrite each other.
 *
 * Never deleted: "delete" archives it, and the history stays — like team chat,
 * tasks are part of the company record.
 */

const OrderRefSchema = new mongoose.Schema(
  {
    target: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
    // Snapshotted (invoiceService.orderNumber), so the task reads the same as the invoice.
    code: { type: String, required: true, maxlength: 40 },
  },
  { _id: false },
);

const HistorySchema = new mongoose.Schema(
  {
    at: { type: Date, required: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    byName: { type: String, default: '' },
    action: { type: String, required: true }, // created, status, assignee, due, start, tags, priority, edited, archived, restored, file_added, file_removed
    from: { type: String, default: '' },
    to: { type: String, default: '' },
  },
  { _id: false },
);

/**
 * A file in private storage (services/taskFileService.js) — on the task, or on a
 * comment (models/StaffTaskComment.js). `publicId` is the storage key
 * `tasks/<taskId>/<name>`; the browser only ever sees /staff/tasks/:id/files/:name.
 */
export const FileSchema = new mongoose.Schema(
  {
    publicId: { type: String, required: true },
    provider: { type: String, default: 'r2' },
    kind: { type: String, enum: ['image', 'video', 'file'], required: true },
    name: { type: String, required: true, maxlength: 100 },
    mime: { type: String, required: true },
    size: { type: Number, default: 0 },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    byName: { type: String, default: '' },
    at: { type: Date, default: null },
  },
  { _id: false },
);

/**
 * The task a sub-task belongs to. Its number and title are copied here (and the
 * title kept up to date when the parent is renamed), so a list row shows
 * "in T-20 Diwali stock check" without loading the parent — and so does someone
 * who may see the sub-task but not the parent.
 */
const ParentRefSchema = new mongoose.Schema(
  {
    task: { type: mongoose.Schema.Types.ObjectId, ref: 'StaffTask', required: true },
    number: { type: Number, required: true },
    title: { type: String, default: '' },
  },
  { _id: false },
);

/**
 * One step of a task's checklist ("Pack", "Label", "Book courier"). Ticking a step
 * never completes the task by itself — the person still moves the task to Done.
 */
const ChecklistItemSchema = new mongoose.Schema(
  {
    text: { type: String, required: true, trim: true, maxlength: 200 },
    done: { type: Boolean, default: false },
    doneAt: { type: Date, default: null },
    doneByName: { type: String, default: '' },
    /** The browser's id for adding this step, so a double-click adds it once. */
    key: { type: String, default: undefined, maxlength: 64 },
  },
  { _id: true },
);

/** One person doing the task, with their name when it was given (so a list never looks names up). */
const PersonSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    name: { type: String, default: '' },
    /**
     * Their team when they were given it (null for the admin), so taking one
     * person off a shared task leaves the others' teams right. Tasks filled in by
     * the backfill have one person and no `team` here: the task's `team` is theirs.
     * Not stored for followers (following never lets a head see a task).
     */
    team: { type: String, default: undefined },
    /**
     * Did they take the task on at its date? `null` = given by someone else and not
     * answered yet (Accept, or "can't make this date"); a Date = accepted (giving
     * it to yourself counts). Absent on tasks given before this existed: nothing asked.
     */
    acceptedAt: { type: Date, default: undefined },
  },
  { _id: false },
);

/**
 * A manager's approval for a due date more than the admin's limit away (9 days by
 * default; services/taskDueRules.js). It is for that exact `dueOn`: changing the
 * date drops it and the rules run again, and moving it within the limit clears it.
 * Who may decide lives in services/staffTaskService.js (mayApproveDue).
 */
const DueApprovalSchema = new mongoose.Schema(
  {
    status: { type: String, enum: ['pending', 'approved', 'rejected'], required: true },
    /** The date asked for — the task's `dueOn` when it was asked. */
    dueOn: { type: String, required: true },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    requestedByName: { type: String, default: '' },
    requestedAt: { type: Date, required: true },
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    decidedByName: { type: String, default: '' },
    decidedAt: { type: Date, default: null },
    /**
     * Who must decide (owner, 2026-11-30): the team whose head approves — the
     * requester's own team — or null for the admin (a head's own request, no team,
     * or no other head in it). Set when asked; absent on requests made before this,
     * which stay with the admin. services/staffTaskService.js routeApproval.
     */
    approverTeam: { type: String, default: null },
    /** The head(s) it went to when asked, for "Waiting for Rahul (Sales head)". */
    approverName: { type: String, default: '' },
    /** "Auto": approved because whoever set the date is a manager of it. */
    auto: { type: Boolean, default: undefined },
    note: { type: String, default: '', maxlength: 500 },
  },
  { _id: false },
);

/**
 * Why a task is (or will be) late — the person doing it picks one and says what
 * happened (services/staffTaskService.js askNewDate). Plain words, shown as is.
 */
export const LATE_REASONS = Object.freeze({
  waiting_on_someone: 'Waiting on someone else',
  more_work: 'Too much other work',
  needed_info: 'Needed more information',
  outside_delay: 'Customer, supplier or courier delay',
  forgot: 'Forgot or missed it',
  other: 'Other',
});

/**
 * "I need a new date": asked by someone doing the task, decided by whoever gave
 * it (or a head / the admin). Asked after the deadline (`late`), the task stays
 * red until it is decided. One at a time; a new ask replaces a decided one.
 */
const LateRequestSchema = new mongoose.Schema(
  {
    status: { type: String, enum: ['pending', 'approved', 'rejected'], required: true },
    /** Asked after the deadline had passed (a miss), not before it. */
    late: { type: Boolean, required: true },
    /** "I can't make this date", asked before accepting the task: not a miss, not an early ask. */
    atStart: { type: Boolean, default: undefined },
    reason: { type: String, enum: Object.keys(LATE_REASONS), required: true },
    note: { type: String, required: true, maxlength: 500 },
    /** The deadline when it was asked ('YYYY-MM-DD' or 'YYYY-MM-DD HH:mm'). */
    fromDue: { type: String, required: true },
    /** The date asked for. */
    dueOn: { type: String, required: true },
    dueTime: { type: String, default: null },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    requestedByName: { type: String, default: '' },
    requestedAt: { type: Date, required: true },
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    decidedByName: { type: String, default: '' },
    decidedAt: { type: Date, default: null },
    /**
     * Who must decide (owner, 2026-11-30): the team whose head approves — the
     * requester's own team — or null for the admin (a head's own request, no team,
     * or no other head in it). Set when asked; absent on requests made before this,
     * which stay with the admin. services/staffTaskService.js routeApproval.
     */
    approverTeam: { type: String, default: null },
    /** The head(s) it went to when asked, for "Waiting for Rahul (Sales head)". */
    approverName: { type: String, default: '' },
    /** The date the approver gave — theirs when they picked a different one. */
    approvedDue: { type: String, default: '' },
    decisionNote: { type: String, default: '', maxlength: 500 },
  },
  { _id: false },
);

/**
 * Every time an open task's deadline moved — kept so the on-time record can't be
 * wiped by moving the date. Append-only, newest last, capped (DATE_MOVES_CAP).
 */
const DateMoveSchema = new mongoose.Schema(
  {
    at: { type: Date, required: true },
    fromDue: { type: String, required: true },
    toDue: { type: String, required: true },
    /** The old deadline had already passed: this move was a miss. */
    late: { type: Boolean, required: true },
    /** 'request' (asked and approved), 'start' (asked before accepting it) or 'edit' (whoever gave it changed it). */
    how: { type: String, enum: ['request', 'start', 'edit'], required: true },
    reason: { type: String, default: '' },
    note: { type: String, default: '', maxlength: 500 },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    byName: { type: String, default: '' },
  },
  { _id: false },
);
export const DATE_MOVES_CAP = 30;

export const TASK_STATUSES = Object.freeze(['todo', 'in_progress', 'waiting', 'done']);
/** What anyone may pick. 'waiting' stays in TASK_STATUSES only so old rows still validate. */
export const TASK_PICKABLE_STATUSES = Object.freeze(['todo', 'in_progress', 'done']);
/** The status a task is shown with: a retired 'waiting' reads as in progress. */
export const shownStatus = (status) => (status === 'waiting' ? 'in_progress' : status);
export const TASK_PRIORITIES = Object.freeze(['urgent', 'high', 'normal', 'low']);
export const TASK_BUCKETS = Object.freeze(['open', 'done', 'archived']);

/**
 * How often a task comes back (services/taskRepeat.js). When it is marked done,
 * the next copy is made with the next due date (services/staffTaskService.js
 * makeNextRepeat). `day` is the day of the month, for months only.
 */
const RepeatSchema = new mongoose.Schema(
  {
    every: { type: Number, required: true, min: 1, max: 99 },
    unit: { type: String, enum: ['day', 'week', 'month'], required: true },
    day: { type: Number, default: undefined, min: 1, max: 31 },
  },
  { _id: false },
);

const StaffTaskSchema = new mongoose.Schema(
  {
    number: { type: Number, required: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, default: '', maxlength: 120000 }, // words ≤ DESCRIPTION_MAX (20,000); formatted HTML may be up to 6× longer
    status: { type: String, enum: TASK_STATUSES, default: 'todo', required: true },
    priority: { type: String, enum: TASK_PRIORITIES, default: 'normal', required: true },
    /** IST calendar day, 'YYYY-MM-DD' — a day, not an instant, so "due today" means the same thing to everyone. */
    dueOn: { type: String, default: null },
    /**
     * Optional IST time on the due day, 'HH:mm' (24-hour). Never without `dueOn`
     * (the service refuses it, and clearing the day clears it). With a time the
     * task is late from that minute; without one, from the next day.
     */
    dueTime: { type: String, default: null },
    /** When work should start, same 'YYYY-MM-DD' form. Never after `dueOn` (the service refuses it). */
    startOn: { type: String, default: null },
    /**
     * Short labels ("supplier", "diwali"), stored lower-case so one word is one tag
     * whoever typed it. At most TAGS_MAX (services/staffTaskService.js).
     */
    tags: { type: [String], default: undefined },
    assignee: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    assigneeName: { type: String, default: '' },
    /** The assignee's team when it was given (null for the admin's own tasks) — whose head sees it. */
    team: { type: String, default: null },
    /*
      One shared task, several people (Tasks phase 4). These are the source of
      truth: every list, rule and pop-up reads them. Older tasks got them from
      scripts/backfill-task-assignees.js. `assignee` / `assigneeName` / `team`
      above still name the FIRST person, so older code and the 4a rollback keep
      working; nothing reads them for a decision any more.
    */
    /** Everyone doing the task, in the order they were given it. */
    assignees: { type: [PersonSchema], default: undefined },
    /** The team of each person in `assignees` (null for the admin), once each — whose heads see it. */
    teams: { type: [String], default: undefined },
    /**
     * People who follow the task without doing it: they see it, comment and hear
     * about it, but cannot move it. Names are kept like `assignees`, so a list
     * shows them without looking anyone up.
     */
    followers: { type: [PersonSchema], default: undefined },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, default: '' },
    order: { type: OrderRefSchema, default: null },
    /*
      Sub-tasks (Tasks phase 5): a sub-task is a whole task of its own (people,
      status, comments) that names its parent here. One level only: a sub-task
      never has sub-tasks of its own.
    */
    parent: { type: ParentRefSchema, default: undefined },
    /**
     * On a parent: how many of its sub-tasks are not archived, and how many of
     * those are done (the "1/2" on its row). Counted from the sub-tasks on every
     * change to one of them (services/staffTaskService.js recountSubtasks), never
     * added to or taken from, so it cannot drift.
     */
    subtasks: {
      type: new mongoose.Schema({ total: { type: Number, default: 0 }, done: { type: Number, default: 0 } }, { _id: false }),
      default: undefined,
    },
    /** Archived because its parent was: restoring the parent brings it back (and only it). */
    archivedWithParent: { type: Boolean, default: undefined },
    /**
     * Set when one task was given to several people: each person has their own
     * copy, and every copy carries the same `group` (and how many there were).
     */
    group: { type: mongoose.Schema.Types.ObjectId, default: null },
    groupSize: { type: Number, default: undefined },
    /**
     * The list it is filed in (models/StaffTaskList.js) — always one of a team on
     * the task; null is the space's "Other tasks". Organisation only: it never
     * decides who sees the task.
     */
    list: { type: mongoose.Schema.Types.ObjectId, default: null },
    /**
     * The project it belongs to (models/StaffProject.js), or none. Everyone who
     * sees the project may read and comment on it (services/staffTaskService.js canSee).
     */
    project: { type: mongoose.Schema.Types.ObjectId, default: undefined },
    /**
     * Which of its project's lists it is in (StaffProject.lists[]._id), or none.
     * Read against the project when shown: an id the project no longer has
     * reads as "no list", so a list deleted mid-way never strands a task.
     */
    projectList: { type: mongoose.Schema.Types.ObjectId, default: undefined },
    /**
     * Its project's own status ("Review", "Waiting on supplier":
     * StaffProject.statuses[]._id), when the project has its own statuses.
     * `status` always holds that status's kind (todo / in_progress / done), so
     * everything that counts or sorts by status keeps working unchanged.
     * `stageName` is the name, copied so every list can show it without a lookup.
     */
    stage: { type: mongoose.Schema.Types.ObjectId, default: undefined },
    stageName: { type: String, default: undefined, maxlength: 30 },
    /**
     * Where an imported task came from ("clickup:<task id>"), so running an
     * import again updates nothing twice and creates no copies
     * (scripts/import-clickup.js).
     */
    importKey: { type: String, default: undefined, maxlength: 100 },
    /**
     * A private task in its maker's Personal list: only they see it — not the
     * team, not a head, not the admin. It has no teams, followers or list, and
     * can never be given to anyone (services/staffTaskService.js).
     */
    personal: { type: Boolean, default: undefined },
    /** How often it repeats; none for a one-off task. Never on a sub-task. */
    repeat: { type: RepeatSchema, default: undefined },
    /**
     * On a repeat's copy: the task it was made from. Unique (staff_task_repeat_of),
     * so completing a task twice, a retry, or reopen-and-complete makes ONE next copy.
     */
    repeatOf: { type: mongoose.Schema.Types.ObjectId, default: undefined },
    /** On the task a copy was made from: that copy, for the "Next: T-1050" link. */
    repeatNext: {
      type: new mongoose.Schema({ task: { type: mongoose.Schema.Types.ObjectId, required: true }, number: { type: Number, required: true } }, { _id: false }),
      default: undefined,
    },
    /** Set only for a date that needed a manager's approval (DueApprovalSchema above). */
    dueApproval: { type: DueApprovalSchema, default: undefined },
    /** "I need a new date" (LateRequestSchema above). */
    lateRequest: { type: LateRequestSchema, default: undefined },
    /** Times this task's deadline passed before it was done (each late date move adds one). */
    misses: { type: Number, default: undefined, min: 0 },
    dateMoves: { type: [DateMoveSchema], default: undefined },
    /**
     * Deadline alerts already sent (services/taskAlertService.js writes it, nothing else).
     * `due` is the deadline they belong to ("2026-11-25 17:00"); each level holds when it
     * was claimed. A new date means a new `due`, so the ladder starts again. Claimed
     * with a compare-and-set, so a second sweep or a replica never sends twice.
     */
    alerts: {
      type: new mongoose.Schema({
        due: { type: String, required: true },
        today: { type: Date, default: null },
        soon: { type: Date, default: null },
        late: { type: Date, default: null },
        head: { type: Date, default: null },
        admin: { type: Date, default: null },
      }, { _id: false }),
      default: undefined,
    },
    /** How long it should take, in whole minutes (null: not planned). */
    estimateMinutes: { type: Number, default: null, min: 1, max: 60000 },
    bucket: { type: String, enum: TASK_BUCKETS, default: 'open', required: true },
    rank: { type: String, required: true },
    rev: { type: Number, default: 1 },
    completedAt: { type: Date, default: null },
    archivedAt: { type: Date, default: null },
    /** At most CHECKLIST_MAX steps (services/staffTaskService.js); changing them does not bump `rev`. */
    checklist: { type: [ChecklistItemSchema], default: [] },
    /** Files on the task itself, at most TASK_FILES_MAX (services/taskFileService.js); adding one does not bump `rev`. */
    files: { type: [FileSchema], default: [] },
    commentCount: { type: Number, default: 0 },
    lastCommentAt: { type: Date, default: null },
    /**
     * The browser's id for this create, so a double-click or a retried request makes
     * one task. A copy for one of several people stores `<clientId>.<personId>`.
     */
    clientId: { type: String, default: undefined, maxlength: 100 },
    history: { type: [HistorySchema], default: [] },
  },
  { timestamps: true },
);

/*
  Every index below is also built at startup by config/db.js ensureCriticalIndexes
  (autoIndex is off in production), under the same names. Each list is
  equality(person or team) + equality(bucket) + range/sort(rank, _id): the keyset
  page and the overdue / due-today filters are both a single index range.
*/
StaffTaskSchema.index({ number: 1 }, { unique: true, name: 'staff_task_number' });
StaffTaskSchema.index({ assignee: 1, bucket: 1, rank: 1, _id: 1 }, { name: 'staff_task_assignee' });
StaffTaskSchema.index({ team: 1, bucket: 1, rank: 1, _id: 1 }, { name: 'staff_task_team' });
StaffTaskSchema.index({ createdBy: 1, bucket: 1, rank: 1, _id: 1 }, { name: 'staff_task_creator' });
StaffTaskSchema.index({ bucket: 1, rank: 1, _id: 1 }, { name: 'staff_task_all' });
// The same lists once a task has several people: multikey on the person / team,
// one key per entry, so "my tasks" and "my team's tasks" stay one index range.
StaffTaskSchema.index({ 'assignees.user': 1, bucket: 1, rank: 1, _id: 1 }, { name: 'staff_task_assignees' });
StaffTaskSchema.index({ teams: 1, bucket: 1, rank: 1, _id: 1 }, { name: 'staff_task_teams' });
// One list of a team's space (or its "Other tasks", list: null), the same way.
StaffTaskSchema.index({ teams: 1, list: 1, bucket: 1, rank: 1, _id: 1 }, { name: 'staff_task_team_list' });
// "Following": the tasks someone follows, the same way.
StaffTaskSchema.index({ 'followers.user': 1, bucket: 1, rank: 1, _id: 1 }, { name: 'staff_task_followers' });
// One person's Personal list. Partial: most tasks are not personal.
StaffTaskSchema.index(
  { createdBy: 1, bucket: 1, rank: 1, _id: 1 },
  { partialFilterExpression: { personal: true }, name: 'staff_task_personal' },
);
/*
  One project's tasks, in list order. NOT partial on purpose: with a partial
  index the query must restate `$type`, and then the planner no longer sees the
  project as an equality and sorts every row of the project in memory (measured
  in tests/staffProjectIndexUsage.test.js). One small key per task is cheaper.
*/
StaffTaskSchema.index({ project: 1, bucket: 1, rank: 1, _id: 1 }, { name: 'staff_task_project' });
// The tasks linked to one order (the admin's lookup), newest first. Partial: most tasks have no order.
StaffTaskSchema.index(
  { 'order.target': 1, _id: -1 },
  { partialFilterExpression: { 'order.target': { $type: 'objectId' } }, name: 'staff_task_order' },
);
// One imported task per source task: what makes re-running an import safe. Partial: most tasks are not imported.
StaffTaskSchema.index(
  { importKey: 1 },
  { unique: true, partialFilterExpression: { importKey: { $type: 'string' } }, name: 'staff_task_import_key' },
);
// One next copy per repeating task: what makes "done" twice safe. Partial: most tasks are not copies.
StaffTaskSchema.index(
  { repeatOf: 1 },
  { unique: true, partialFilterExpression: { repeatOf: { $type: 'objectId' } }, name: 'staff_task_repeat_of' },
);
// The copies of one task given to several people. Partial: most tasks have no group.
StaffTaskSchema.index({ group: 1 }, { partialFilterExpression: { group: { $type: 'objectId' } }, name: 'staff_task_group' });
// The sub-tasks of one task, in list order. Partial: most tasks are not sub-tasks.
StaffTaskSchema.index(
  { 'parent.task': 1, bucket: 1, rank: 1, _id: 1 },
  { partialFilterExpression: { 'parent.task': { $type: 'objectId' } }, name: 'staff_task_parent' },
);
/*
  "Waiting for my approval": the pending ones of a team (a head) or of all teams
  (the admin). Partial on the equality the query always states, so the index
  holds only the handful of tasks waiting right now.
*/
StaffTaskSchema.index(
  { 'dueApproval.status': 1, teams: 1, rank: 1, _id: 1 },
  { partialFilterExpression: { 'dueApproval.status': 'pending' }, name: 'staff_task_due_approval' },
);
// New dates waiting for whoever gave the task, or for a team's head / the admin (partial: only those).
StaffTaskSchema.index(
  { 'lateRequest.status': 1, createdBy: 1, rank: 1, _id: 1 },
  { partialFilterExpression: { 'lateRequest.status': 'pending' }, name: 'staff_task_new_date_giver' },
);
StaffTaskSchema.index(
  { 'lateRequest.status': 1, teams: 1, rank: 1, _id: 1 },
  { partialFilterExpression: { 'lateRequest.status': 'pending' }, name: 'staff_task_new_date_team' },
);
// The deadline sweep: open tasks due in a few-day window (partial: open and dated only).
StaffTaskSchema.index(
  { dueOn: 1, _id: 1 },
  { partialFilterExpression: { bucket: 'open', dueOn: { $type: 'string' } }, name: 'staff_task_due_sweep' },
);
// `$type`, not `$ne`/`$exists: true` on null — MongoDB rejects `$ne` in a partialFilterExpression.
StaffTaskSchema.index(
  { createdBy: 1, clientId: 1 },
  { unique: true, partialFilterExpression: { clientId: { $type: 'string' } }, name: 'staff_task_client_id' },
);

export default mongoose.models.StaffTask || mongoose.model('StaffTask', StaffTaskSchema);
