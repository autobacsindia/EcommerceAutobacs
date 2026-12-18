import type { FaceStatus } from '../src/api/types';
import { faceSetup } from '../src/lib/faceSetup';

const face = (x: Partial<FaceStatus>): FaceStatus => ({
  status: 'enrolled', consentVersion: 'v', consentCurrent: true, currentConsentVersion: 'v', enrolledAt: null, ...x,
});

describe('faceSetup', () => {
  test('enrolled and current → ready (older servers without the flag too)', () => {
    expect(faceSetup(face({ needsReenrol: false }))).toBe('ready');
    expect(faceSetup(face({}))).toBe('ready');
  });
  test('enrolled by an older engine → redo before the clock-in', () => {
    expect(faceSetup(face({ needsReenrol: true }))).toBe('redo');
  });
  test('never set up, withdrawn or deleted → setup', () => {
    for (const status of ['none', 'withdrawn', 'deleted', 'reenrol_allowed'] as const) expect(faceSetup(face({ status }))).toBe('setup');
  });
});
