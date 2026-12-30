/**
 * The installer journey in the app: what each step asks for before it is sent, what is
 * sent, what the person is told, and who gets the list. The rules are the server's.
 */
import fs from 'fs';
import path from 'path';
import { createOpsApi, opsPaths, type InstallerJourney, type OrderInstaller } from '../src/api/ops';
import { checkText, emptyDraft, listFilter, STEP_BUTTONS, STEP_FORMS, stepBody, stepMissing, stepSaid, waitingText } from '../src/lib/installerJourney';
import { accessFor } from '../src/lib/roles';
import { sectionsFor, withInstallerJourney } from '../src/lib/sections';

const signed = { at: '2026-12-30T06:00:00Z', by: 'Asha', note: '' };
const journey = (extra: Partial<InstallerJourney> = {}): InstallerJourney => ({
  stages: [], stopped: false, waiting: [], checklist: [{ key: 'noDamage', label: 'No damage' }, { key: 'packing', label: 'Packing is good' }],
  customer: null, ask: null, agreed: null, before: null, arrived: null, after: null, problem: null, fitted: null, handover: null,
  can: {} as InstallerJourney['can'], undo: null, ...extra,
});
const TODAY = '2026-12-30';
const draft = (step: Parameters<typeof emptyDraft>[0], extra = {}) => ({ ...emptyDraft(step, TODAY), ...extra });
const GOOD = { noDamage: 'ok', packing: 'ok' } as const;
const BAD = { noDamage: 'problem', packing: 'ok' } as const;

test('every step has a button and a form', () => {
  expect(STEP_BUTTONS.map((b) => b.step).sort()).toEqual(Object.keys(STEP_FORMS).sort());
});

test('the customer’s date is never guessed; the others start on today', () => {
  expect(stepMissing('customer', journey(), draft('customer'))).toBe('Choose a date.');
  expect(draft('arrived').date).toBe(TODAY);
});

test.each([
  ['an unanswered line', 'before', { answers: { noDamage: 'ok' } }, /every line/],
  ['no photo and no words', 'before', { answers: GOOD }, /Add a photo of the product/],
  ['damage without words', 'after', { answers: BAD, photos: 1 }, /what is wrong/],
  ['damage without a photo', 'after', { answers: BAD, note: 'Dent' }, /at least one photo/],
  ['skipping without a reason', 'before', { skipped: true }, /reason/],
  ['closing without saying how', 'resolve', { note: 'x' }, /how the problem was settled/],
  ['taking back without a reason', 'undo', {}, /reason/],
] as const)('%s is stopped', (_, step, extra, words) => {
  expect(stepMissing(step, journey(), draft(step, extra))).toMatch(words);
});

test('what is sent: the checklist, the customer’s own day, and a reason once it has left', () => {
  expect(stepMissing('before', journey(), draft('before', { answers: GOOD, photos: 1 }))).toBe('');
  expect(stepBody('before', journey(), draft('before', { answers: GOOD, note: ' ok ' }))).toEqual({ note: 'ok', answers: JSON.stringify(GOOD) });
  expect(stepBody('agree', journey({ customer: { ...signed, date: '2027-01-04' } }), draft('agree'))).toEqual({ note: '', date: '2027-01-04' });
  const gone = journey({ arrived: { ...signed, date: TODAY } });
  expect(stepBody('before', gone, draft('before', { note: 'Sent by supplier' }))).toEqual({ note: 'Sent by supplier', skipped: 'true' });
  expect(stepBody('undo', journey({ undo: 'fitted' }), draft('undo', { note: 'Wrong order' }))).toEqual({ note: 'Wrong order', what: 'fitted' });
});

test('photos and the copy it was made from go in one form', async () => {
  const sent: [string, FormData][] = [];
  const http = { upload: async (path: string, form: FormData) => { sent.push([path, form]); return { installer: { orderId: 'o' } }; } };
  await createOpsApi({ http: http as never, isWeb: false }).installerStep('o', 'customer', 4, { note: 'x', requestId: 'r1' }, []);
  expect(sent[0][0]).toBe('/staff/order-installers/o/journey/customer');
  expect([sent[0][1].get('rev'), sent[0][1].get('requestId'), sent[0][1].get('note')]).toEqual(['4', 'r1', 'x']);
  expect(opsPaths.installerPhoto('a/b', 'p')).toBe('/api/v1/staff/order-installers/a%2Fb/journey/photos/p');
});

test('the list is asked for by team tab or by search state, never both', () => {
  expect(opsPaths.installerRequests({ ...listFilter(true, 'needed', 'mine') })).toBe('/staff/order-installers?tab=mine');
  expect(opsPaths.installerRequests({ ...listFilter(false, 'needed', 'mine') })).toBe('/staff/order-installers?status=needed');
});

test('says what happened and who is next, or that it is on hold', () => {
  const o = (j: InstallerJourney) => ({ journey: j }) as OrderInstaller;
  expect(stepSaid('customer', o(journey({ waiting: [{ key: 'agree', team: 'operations', text: 'Confirm the date with the installer', mine: true }] }))))
    .toBe('The customer’s date is saved. Next: Operations: Confirm the date with the installer');
  expect(stepSaid('handover', o(journey()))).toMatch(/Nothing more is waiting/);
  expect(stepSaid('after', o(journey({ problem: { ...signed, points: '', photos: [], closed: null } })))).toMatch(/On hold/);
  expect(waitingText({ team: 'sales', text: 'Ask the customer', mine: true })).toBe('Your team: Ask the customer');
  expect(checkText({ ...signed, skipped: false, late: false, photos: [], answers: [{ key: 'a', label: 'No damage', wrong: 'Damaged', ok: false }] })).toBe('Problem: Damaged');
});

test('GTM and Procurement get the list only while the journey is on; Operations always', () => {
  const has = (team: string, on: boolean) => {
    const me = { role: 'staff', staff: { team, active: true, gtmRole: 'executive' } } as never;
    const access = accessFor(me);
    return withInstallerJourney(sectionsFor(access, me), access, on).some((s) => s.id === 'installer-requests');
  };
  expect(['sales', 'procurement', 'operations', 'accounts'].map((t) => [has(t, false), has(t, true)]))
    .toEqual([[false, false], [false, false], [true, true], [false, false]].map((x, n) => (n < 2 ? [false, true] : x)));
});

test('the screen itself lets in every team the menu offers it to', () => {
  const layout = fs.readFileSync(path.join(__dirname, '..', 'app', '_layout.tsx'), 'utf8');
  expect(layout).toMatch(/guard=\{signedIn && access\.installerSteps\}>\s*<Stack\.Screen name="installer-requests"[^\n]*\n\s*<\/Stack\.Protected>/);
});
