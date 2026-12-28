/**
 * Every RV Team notification type opens the record it is about, and a push to
 * the app never carries a path the app does not know. The list of examples is
 * shared with the app's own test (Mobile/autobacs-team/tests).
 */
import fs from 'node:fs';
import { openPathOf } from '../services/hr/notify/openPath.js';
import HrNotification from '../models/hr/HrNotification.js';

const FIXTURE = new URL('../../../Mobile/autobacs-team/tests/fixtures/notificationDestinations.json', import.meta.url);
const cases = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));

test('the shared list covers every notification type the server can send', () => {
  const types = new Set(cases.map((c) => c.type));
  expect(HrNotification.schema.path('type').enumValues.filter((t) => !types.has(t))).toEqual([]);
});

test.each(cases.map((c) => [`${c.type} ${c.key}`, c]))('%s', (_, c) => {
  expect(openPathOf(c)).toBe(c.openPath);
});

test('unknown types and malformed keys give no path (the list screen is used)', () => {
  for (const n of [undefined, {}, { type: 'leave_decided' }, { type: 'leave_decided', key: 'leave:../../x:approved' },
    { type: 'constructor', key: 'x' }, { type: 'missed_punch', key: 'missed_out:1:2026-12-01' }]) {
    expect(openPathOf(n)).toBeNull();
  }
});
