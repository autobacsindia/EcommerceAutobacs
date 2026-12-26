/// <reference types="node" />
/**
 * Every Call button on a lead must tell the server (26 Dec 2026: the app's lead screens
 * did not, so "No response" after a real call never counted toward the daily target).
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { FOLLOW_UP_OPTIONS } from '../src/lib/leads';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

test.each([
  ['app/leads/[id].tsx', "onCall={() => noteCall('lead', id)}"],
  ['app/meta-leads/[id].tsx', "onCall={() => noteCall('meta_lead', id)}"],
  ['app/calendar/lead/[id].tsx', "onCall={() => noteCall(kind === 'meta' ? 'meta_lead' : 'lead', id)}"],
  ['src/sales/CheckoutRescueList.tsx', "noteCall('lead', row.leadId); void Linking.openURL"],
])('%s counts the call', (file, wired) => {
  expect(read(file)).toContain(wired);
});

test('the shared Call button runs onCall before it opens the dialer', () => {
  expect(read('src/ui/Contact.tsx')).toContain('onCall?.(); void Linking.openURL(`tel:');
});

test('"No response" says when it counts', () => {
  expect(FOLLOW_UP_OPTIONS.find((o) => o.value === 'no_response')?.hint).toMatch(/only if you pressed Call/);
});
