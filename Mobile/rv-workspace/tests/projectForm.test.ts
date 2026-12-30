import type { Job, Slip } from '../src/api/tasks';
import type { FormTemplate } from '../src/api/taskTools';
import {
  asksFirst, blanks, detailGroups, detailsBody, fillFromOrder, fromTemplateWords, jobDetailsDraft, lostFields, missingField, ownedLine, projectBody, projectChanges,
  projectDraft, projectProblem, reminderHeading, slipBody, slipDraft, slipsOf, starterStages, switchForm,
} from '../src/lib/projectForm';

const job = (extra: Partial<Job> = {}): Job => ({
  id: 'p1', code: 'PRJ-1', name: 'Hilux', description: '', colour: 'red', owner: { id: 'o', name: 'O' }, people: [{ id: 'o', name: 'O' }, { id: 'm', name: 'M' }],
  startOn: null, dueOn: '2026-12-30', status: 'on_track', statusLabel: 'On track', progress: { total: 0, done: 0, overdue: 0, percent: 0 }, details: null, archivedAt: null, rev: 3,
  lists: [{ id: 'l1', name: 'Parts' }], statuses: [], statusOverride: null, ...extra,
});
const form = (key: string, keys: string[]): FormTemplate => ({
  key, label: key, hint: '', groups: { a: 'Customer', money: 'Money' },
  fields: keys.map((k) => ({ key: k, label: k === 'quoted' ? 'Quoted (₹)' : k, type: k === 'quoted' ? 'money' : k === 'day' ? 'date' : 'text', group: k === 'quoted' ? 'money' : 'a', required: k === 'name' })),
});

describe('project form', () => {
  test('an untouched form sends nothing; a changed one sends that field only', () => {
    const b = projectDraft(job());
    expect(projectChanges(b, { ...b })).toEqual({});
    expect(projectChanges(b, { ...b, name: ' New ', dueOn: '', statusOverride: 'at_risk' })).toEqual({ name: 'New', dueOn: null, statusOverride: 'at_risk' });
    expect(projectChanges(b, { ...b, lists: [...b.lists, { key: 'x', name: 'Fit' }] })).toEqual({ lists: [{ id: 'l1', name: 'Parts' }, { name: 'Fit' }] });
  });
  test('the owner is never also a member, and a template replaces lists and statuses', () => {
    const d = { ...projectDraft(undefined, 'me'), name: 'A', memberIds: ['me', 'x'] };
    expect(projectBody(d).memberIds).toEqual(['x']);
    const t = projectBody({ ...d, templateId: 't1', stages: starterStages() });
    expect([t.templateId, t.lists, t.statuses]).toEqual(['t1', undefined, undefined]);
  });
  test('says why it cannot be saved', () => {
    const d = { ...projectDraft(undefined, 'me'), name: 'A' };
    expect(projectProblem(d)).toBe('');
    expect(projectProblem({ ...d, name: ' ' })).toContain('project name');
    expect(projectProblem({ ...d, startOn: '2026-12-31', dueOn: '2026-12-01' })).toContain('after the deadline');
    expect(projectProblem({ ...d, ownerId: '' })).toContain('owner');
    expect(projectProblem({ ...d, lists: [{ key: '1', name: 'A' }, { key: '2', name: ' a ' }] })).toBe('Two lists have the same name.');
    expect(projectProblem({ ...d, stages: starterStages() })).toBe('');
    expect(projectProblem({ ...d, stages: starterStages().slice(1) })).toContain('Not started');
    expect(projectProblem({ ...d, stages: starterStages().slice(0, 2) })).toContain('"Done"');
    // The template's own lists are not this form's to check.
    expect(projectProblem({ ...d, templateId: 't', lists: [{ key: '1', name: '' }] })).toBe('');
  });
  test('what came from a template', () => {
    expect(fromTemplateWords({ name: 'Wrap', tasks: 1, movedEarlier: 2, failed: [{ title: 'Wash' }] }))
      .toBe('Project created from "Wrap" with 1 task. 2 due dates were moved earlier to fit the due-date rules. 1 could not be added: Wash.');
  });
});

describe('job details', () => {
  const details = { template: 'sales', templateLabel: 'Sales', values: { name: 'Asha', quoted: 1500, day: '2026-11-29' }, custom: [{ label: 'Bay', value: '3' }], order: null, balance: 500 };
  test('shown in the form’s groups; the balance is the server’s, never worked out', () => {
    expect(detailGroups(details, form('sales', ['name', 'day', 'quoted']))).toEqual([
      { title: 'Customer', rows: [{ label: 'name', value: 'Asha' }, { label: 'day', value: 'Sun 29 Nov' }] },
      { title: 'Money', rows: [{ label: 'Quoted', value: '₹1,500' }, { label: 'Balance due', value: '₹500' }] },
      { title: 'Other details', rows: [{ label: 'Bay', value: '3' }] },
    ]);
    expect(detailGroups({ ...details, balance: null }, form('sales', ['quoted']))[0].rows).toHaveLength(1);
    expect(detailGroups(null, form('sales', []))).toEqual([]);
  });
  test('a new one starts on the sales form for a sales or operations job', () => {
    expect(jobDetailsDraft(job({ teams: [{ value: 'operations', label: 'Ops' }] })).template).toBe('sales');
    expect(jobDetailsDraft(job()).template).toBe('general');
  });
  test('switching the form says what is lost, then drops it', () => {
    const d = jobDetailsDraft(job({ details }));
    const next = form('general', ['name']);
    expect(lostFields(d, next)).toEqual(['quoted', 'day']);
    expect(switchForm(d, next)).toMatchObject({ template: 'general', values: { name: 'Asha' } });
  });
  test('filling from an order keeps what the order does not have; blanks are not sent', () => {
    const d = fillFromOrder({ template: 'general', values: { bay: '2', name: '' }, custom: [{ label: '', value: ' ' }] }, { order: { id: 'o1', number: 'AB-1' }, values: { name: 'Ravi' } });
    expect(detailsBody({ ...d, values: { ...d.values, x: ' ' } })).toEqual({ template: 'sales', values: { bay: '2', name: 'Ravi' }, custom: [], orderId: 'o1' });
    // Untouched link: not sent, so the server keeps it.
    expect('orderId' in detailsBody(jobDetailsDraft(job({ details })))).toBe(false);
    expect(missingField({ ...d, values: {} }, form('sales', ['name']))).toBe('name');
  });
});

describe('slips', () => {
  const slip: Slip = { key: 'po', label: 'Purchase', missing: ['Driver', 'Phone'], fields: [{ key: 'd', label: 'Driver', type: 'text' }, { key: 'i', label: 'Items', type: 'items' }], values: { i: [{ name: 'Pen', qty: 2, rate: 10 }] } };
  test('asks its own boxes only from someone who may fill them', () => {
    expect([asksFirst(slip, true), asksFirst(slip, false), asksFirst({ ...slip, fields: [] }, true)]).toEqual([true, false, false]);
    expect(blanks(slip, true)).toEqual(['Phone']);
    expect(blanks(slip, false)).toEqual(['Driver', 'Phone']);
    expect(slipsOf({ slips: [] })[0].key).toBe('summary');
  });
  test('last answers are filled in, empty item rows are not sent', () => {
    const d = slipDraft(slip);
    expect(d).toEqual({ d: '', i: [{ name: 'Pen', qty: '2', rate: '10' }] });
    expect(slipBody({ d: ' Raju ', i: [...(d.i as []), { name: '', qty: '', rate: '' }] })).toEqual({ d: 'Raju', i: [{ name: 'Pen', qty: '2', rate: '10' }] });
  });
});

test('daily reminder words', () => {
  expect([reminderHeading({ overdue: 1, today: 2 }), reminderHeading({ overdue: 0, today: 2 }), reminderHeading(undefined)])
    .toEqual(['1 item overdue: please update', '2 items due today: please update', 'Your projects today']);
  expect(ownedLine({ open: 1, late: 1, dueToday: 0, projectLate: true, projectDueToday: false })).toBe('1 open task, 1 late, past its deadline');
});
