/**
 * A project's forms: the project itself, its job details and a slip's own
 * boxes. Same limits and words as RV web (components/tasks/Projects.tsx,
 * ProjectDetails.tsx, SlipMenu.tsx). Amounts are never worked out here.
 * Pure: tests/projectForm.test.ts.
 */
import type { Job, JobDetails, Slip, SlipItem, StageType } from '../api/tasks';
import type { DetailsInput, FormTemplate, FromTemplate, ProjectInput } from '../api/taskTools';
import { formatDay } from './dates';
import { rupees } from './format';

export const PROJECT_NAME_MAX = 80;
export const LISTS_MAX = 20;
export const STAGES_MAX = 12;
export const STAGE_NAME_MAX = 30;
export const MEMBERS_MAX = 49;
export const ITEMS_MAX = 50;

/** `key` keeps a row's box in place while rows are added or removed. */
export type ListDraft = { key: string; id?: string; name: string };
export type StageDraft = ListDraft & { colour: string; type: StageType };
export type ProjectDraft = {
  name: string; description: string; colour: string; startOn: string; dueOn: string; ownerId: string; memberIds: string[];
  lists: ListDraft[]; stages: StageDraft[]; statusOverride: string; templateId: string;
};

let seq = 0;
export const rowKey = () => `r${(seq += 1)}`;

export const starterStages = (): StageDraft[] => [
  { key: rowKey(), name: 'To do', colour: 'gray', type: 'todo' },
  { key: rowKey(), name: 'In progress', colour: 'blue', type: 'in_progress' },
  { key: rowKey(), name: 'Done', colour: 'green', type: 'done' },
];
export const STAGE_TYPES: { value: StageType; label: string }[] = [
  { value: 'todo', label: 'Not started' }, { value: 'in_progress', label: 'Active' }, { value: 'done', label: 'Done' },
];

export const projectDraft = (p?: Job, meId = ''): ProjectDraft => ({
  name: p?.name ?? '', description: p?.description ?? '', colour: p?.colour ?? 'blue', startOn: p?.startOn ?? '', dueOn: p?.dueOn ?? '',
  ownerId: p?.owner.id ?? meId,
  memberIds: (p?.people ?? []).flatMap((x) => (x.id && x.id !== p!.owner.id ? [x.id] : [])),
  lists: (p?.lists ?? []).map((l) => ({ key: rowKey(), ...l })),
  stages: (p?.statuses ?? []).map((x) => ({ key: rowKey(), id: x.id, name: x.name, colour: x.colour, type: x.type })),
  statusOverride: p?.statusOverride ?? 'auto', templateId: '',
});

const folded = (x: string) => x.replace(/\s+/g, ' ').trim().toLowerCase();
const twice = (names: string[]) => { const n = names.map(folded); return n.some((x, i) => x && n.indexOf(x) !== i); };

/** Why it cannot be saved ('' = fine): the server's rules, said before it would refuse. */
export function projectProblem(d: ProjectDraft): string {
  if (!d.name.trim()) return 'Add a project name to continue.';
  if (d.startOn && d.dueOn && d.startOn > d.dueOn) return 'The start date is after the deadline.';
  if (!d.ownerId) return 'Pick an owner to continue.';
  if (d.templateId) return '';
  if (d.lists.some((l) => !l.name.trim())) return 'Name every list, or remove the empty one.';
  if (twice(d.lists.map((l) => l.name))) return 'Two lists have the same name.';
  if (!d.stages.length) return '';
  if (d.stages.some((x) => !x.name.trim())) return 'Name every status, or remove the empty one.';
  if (twice(d.stages.map((x) => x.name))) return 'Two statuses have the same name.';
  if (!d.stages.some((x) => x.type === 'todo')) return 'Keep at least one status that counts as "Not started".';
  if (!d.stages.some((x) => x.type === 'done')) return 'Keep at least one status that counts as "Done".';
  return '';
}

export function projectBody(d: ProjectDraft): ProjectInput & { templateId?: string } {
  return {
    name: d.name.trim(), description: d.description.trim(), colour: d.colour, startOn: d.startOn || null, dueOn: d.dueOn || null,
    ownerId: d.ownerId, memberIds: d.memberIds.filter((x) => x !== d.ownerId),
    // A template brings its own lists and statuses.
    ...(d.templateId ? { templateId: d.templateId } : {
      lists: d.lists.map((l) => ({ ...(l.id ? { id: l.id } : {}), name: l.name.trim() })),
      statuses: d.stages.map((x) => ({ ...(x.id ? { id: x.id } : {}), name: x.name.trim(), colour: x.colour, type: x.type })),
    }),
  };
}

/** Only what was changed here, so a save never undoes someone else's edit of another field. */
export function projectChanges(before: ProjectDraft, now: ProjectDraft): Partial<ProjectInput> & { statusOverride?: string } {
  const a = { ...projectBody(before), statusOverride: before.statusOverride } as Record<string, unknown>;
  const b = { ...projectBody(now), statusOverride: now.statusOverride } as Record<string, unknown>;
  return Object.fromEntries(Object.keys(b).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).map((k) => [k, b[k]]));
}

export function fromTemplateWords(f: FromTemplate): string {
  return [
    `Project created from "${f.name}" with ${f.tasks} ${f.tasks === 1 ? 'task' : 'tasks'}.`,
    f.movedEarlier ? `${f.movedEarlier} due ${f.movedEarlier === 1 ? 'date was' : 'dates were'} moved earlier to fit the due-date rules.` : '',
    f.failed.length ? `${f.failed.length} could not be added: ${f.failed.map((x) => x.title).join(', ')}.` : '',
  ].filter(Boolean).join(' ');
}

// ── job details ──────────────────────────────────────────────────────────────

export type DetailsDraft = { template: string; values: Record<string, string>; custom: { label: string; value: string }[]; orderId?: string | null; orderNumber?: string };

export const jobDetailsDraft = (p: Job): DetailsDraft => ({
  template: p.details?.template || (p.teams?.some((t) => t.value === 'sales' || t.value === 'operations') ? 'sales' : 'general'),
  values: Object.fromEntries(Object.entries(p.details?.values ?? {}).map(([k, v]) => [k, v === null ? '' : String(v)])),
  custom: (p.details?.custom ?? []).map((c) => ({ ...c })),
  orderNumber: p.details?.order?.number,
});

/** Filled-in boxes another form has no place for. */
export const lostFields = (d: DetailsDraft, next: FormTemplate | undefined): string[] => {
  const keep = new Set(next?.fields.map((f) => f.key));
  return Object.entries(d.values).filter(([k, v]) => v.trim() && !keep.has(k)).map(([k]) => k);
};
export const switchForm = (d: DetailsDraft, next: FormTemplate): DetailsDraft => {
  const keep = new Set(next.fields.map((f) => f.key));
  return { ...d, template: next.key, values: Object.fromEntries(Object.entries(d.values).filter(([k]) => keep.has(k))) };
};
export const fillFromOrder = (d: DetailsDraft, r: { order: { id: string; number: string }; values: Record<string, string> }): DetailsDraft => ({
  ...d, template: d.template === 'general' ? 'sales' : d.template, orderId: r.order.id, orderNumber: r.order.number, values: { ...d.values, ...r.values },
});
/** The first box that must be filled and is not. */
export const missingField = (d: DetailsDraft, form: FormTemplate | undefined): string =>
  form?.fields.find((f) => f.required && !d.values[f.key]?.trim())?.label ?? '';

export const detailsBody = (d: DetailsDraft): DetailsInput => ({
  template: d.template,
  values: Object.fromEntries(Object.entries(d.values).filter(([, v]) => v.trim() !== '')),
  custom: d.custom.filter((c) => c.label.trim() || c.value.trim()),
  ...(d.orderId !== undefined ? { orderId: d.orderId } : {}),
});

function shown(type: string, value: string | number | null | undefined): string {
  if (value === undefined || value === null || String(value).trim() === '') return '';
  if (type === 'money') return rupees(Number(value));
  if (type === 'date') return formatDay(String(value));
  return type === 'number' ? Number(value).toLocaleString('en-IN') : String(value).trim();
}

/** The filled-in details in the form's own groups; the balance is the server's figure. */
export function detailGroups(d: JobDetails | null | undefined, form: FormTemplate | undefined): { title: string; rows: { label: string; value: string }[] }[] {
  if (!d || !form) return [];
  const groups = Object.entries(form.groups).map(([key, title]) => ({
    title,
    rows: [
      ...form.fields.filter((f) => f.group === key).map((f) => ({ label: f.label.replace(/\s*\(₹\)$/, ''), value: shown(f.type, d.values[f.key]) })).filter((r) => r.value),
      ...(key === 'money' && typeof d.balance === 'number' ? [{ label: 'Balance due', value: rupees(d.balance) }] : []),
    ],
  }));
  groups.push({ title: 'Other details', rows: d.custom.filter((c) => c.value?.trim()).map((c) => ({ label: c.label, value: c.value.trim() })) });
  return groups.filter((g) => g.rows.length);
}

// ── slips ────────────────────────────────────────────────────────────────────

const SUMMARY: Slip = { key: 'summary', label: 'Project summary', missing: [] };
export const slipsOf = (p: Pick<Job, 'slips'>): Slip[] => (p.slips?.length ? p.slips : [SUMMARY]);
/** A slip with boxes of its own asks for them first, when you may fill them in. */
export const asksFirst = (s: Slip, canFill: boolean): boolean => canFill && !!s.fields?.length;
/** What will print blank, leaving out what the slip is about to ask. */
export const blanks = (s: Slip, canFill: boolean): string[] =>
  (asksFirst(s, canFill) ? s.missing.filter((m) => !s.fields!.some((f) => f.label === m)) : s.missing);

export type SlipDraft = Record<string, string | SlipItem[]>;
export const emptyItem = (): SlipItem => ({ name: '', qty: '', rate: '' });
export const slipDraft = (s: Slip): SlipDraft => Object.fromEntries((s.fields ?? []).map((f) => {
  const v = s.values?.[f.key];
  if (f.type === 'items') return [f.key, Array.isArray(v) && v.length ? v.map((r) => ({ name: r.name, qty: String(r.qty), rate: String(r.rate) })) : [emptyItem()]];
  return [f.key, v === undefined || v === null ? '' : String(v)];
}));
export const slipBody = (d: SlipDraft): SlipDraft => Object.fromEntries(Object.entries(d).map(([k, v]) => [
  k, Array.isArray(v) ? v.filter((r) => r.name.trim() || String(r.qty).trim() || String(r.rate).trim()) : v.trim(),
]));

// ── the daily reminder ───────────────────────────────────────────────────────

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** The reminder card's heading, in RV web's words. */
export function reminderHeading(c: { overdue: number; today: number } | undefined): string {
  if (c?.overdue) return `${plural(c.overdue, 'item')} overdue: please update`;
  return c?.today ? `${plural(c.today, 'item')} due today: please update` : 'Your projects today';
}
/** "4 open tasks, 1 late, past its deadline" for a project you own. */
export const ownedLine = (p: { open: number; late: number; dueToday: number; projectLate: boolean; projectDueToday: boolean }): string => [
  plural(p.open, 'open task'), p.late ? `${p.late} late` : '', p.dueToday ? `${p.dueToday} due today` : '',
  p.projectLate ? 'past its deadline' : '', p.projectDueToday ? 'deadline today' : '',
].filter(Boolean).join(', ');
