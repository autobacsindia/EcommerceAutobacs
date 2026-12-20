/** Feature switches screen rules (src/lib/featureSwitches.ts). The server enforces the same. */
import { canChangeSwitches, confirmMatches, offCount, type FeatureApp } from '../src/lib/featureSwitches';

const staff = (team: string, isHead: boolean) => ({ role: 'staff', staff: { team, isHead } }) as never;

test('only the Developer head may change switches', () => {
  expect(canChangeSwitches(staff('developer', true))).toBe(true);
  expect(canChangeSwitches(staff('developer', false))).toBe(false);
  expect(canChangeSwitches(staff('sales', true))).toBe(false);
  expect(canChangeSwitches({ role: 'admin' } as never)).toBe(false);
  expect(canChangeSwitches(null)).toBe(false);
});

test('a risky switch goes off only when its name is typed (case and outer spaces ignored)', () => {
  expect(confirmMatches('Clock-in (face check)', '  clock-in (FACE check) ')).toBe(true);
  expect(confirmMatches('Clock-in (face check)', 'clock-in')).toBe(false);
  expect(confirmMatches('Clock-in (face check)', '')).toBe(false);
});

test('off count per app', () => {
  const app = { app: 'rv-team', label: 'RV Team', audience: 'staff', flags: [{ enabled: false }, { enabled: true }, { enabled: false }] } as unknown as FeatureApp;
  expect(offCount(app)).toBe(2);
});
