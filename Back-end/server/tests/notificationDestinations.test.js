/**
 * Every RV Workspace notification has a destination the app really has.
 * The list is Mobile/rv-workspace/tests/fixtures/notificationDestinations.json;
 * the app's own test proves it opens each one. A new kind or a new hot-soup
 * source fails here until its destination is written down.
 */
import { readFileSync } from 'fs';
import { describe as describeKind, KNOWN_KINDS, pathFor } from '../services/workspacePush/kinds.js';
import { KNOWN_SUBJECTS, subjectPath } from '../services/workspacePush/subjectPaths.js';
import { SOUP_SOURCE_LIST } from '../services/hotSoup/sources.js';
import { workspaceRows } from '../services/followUp/workspaceChannel.js';
import { INBOX_KINDS } from '../models/StaffTaskInbox.js';

const file = new URL('../../../Mobile/rv-workspace/tests/fixtures/notificationDestinations.json', import.meta.url);
const { kinds, subjects } = JSON.parse(readFileSync(file, 'utf8'));
const ID = '65a1b2c3d4e5f6a7b8c9d0e1';
const at = (p) => (p === null ? '/' : p.replace('ID', ID));

test('every kind the server sends is on the list', () => {
  expect(Object.keys(kinds).sort()).toEqual([...KNOWN_KINDS].sort());
  // The panel's own Inbox kinds all reach the phone.
  expect(INBOX_KINDS.filter((k) => !KNOWN_KINDS.includes(k))).toEqual([]);
});

test('every follow-up source is on the list', () => {
  expect(Object.keys(subjects).sort()).toEqual([...KNOWN_SUBJECTS].sort());
  expect(['order', ...SOUP_SOURCE_LIST.map((s) => s.subject)].filter((s) => !subjects[s])).toEqual([]);
});

test.each(Object.entries(kinds))('%s → %s', (kind, to) => {
  const row = { kind, task: ID, number: 1, project: ID, order: ID, event: ID, ref: ID, title: 'T', text: 'x', path: at(to) };
  if (kind === 'release_alert') delete row.task;
  expect(pathFor(row)).toBe(at(to));
  expect(describeKind(row).title).toBeTruthy();
});

test.each(Object.entries(subjects))('a follow-up on a %s → %s', (subject, to) => {
  const delay = subject === 'order' ? { key: 'k', subject, order: ID } : { key: 'k', subject, ref: ID };
  const [row] = workspaceRows({ kind: 'followup_due', level: 'due', recipients: [{ _id: ID }], delay, title: 'T', text: 'x' }, 'key');
  expect(pathFor(row)).toBe(at(to));
});

test('regression: "Follow-up due: @customer" opened My delays instead of the lead', () => {
  const [row] = workspaceRows({ kind: 'followup_due', level: 'due', recipients: [{ _id: ID }], delay: { subject: 'lead', ref: ID }, title: 'Follow-up due: @x', text: 'x' }, 'key');
  expect(pathFor(row)).toBe(`/leads/${ID}`);
});

test('a missing or odd record id never makes a broken link', () => {
  for (const ref of [undefined, null, '', '../x', 'abc']) expect(subjectPath('lead', ref)).toBe('/delays');
  expect(subjectPath('something_new', ID)).toBe('/delays');
  expect(pathFor({ kind: 'calendar_reminder' })).toBe('/calendar');
  expect(pathFor({ kind: 'call_missed', path: 'https://x.test' })).toBe('/leads');
});
