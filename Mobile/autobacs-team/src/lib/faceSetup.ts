/**
 * What the Today screen must do before a clock-in (pure — tests/faceSetup.test.ts).
 *   ready — the face check can run
 *   setup — never set up (or withdrawn): first setup
 *   redo  — set up, but by an older face engine: the server would refuse every
 *           punch, so ask for a new setup BEFORE the tap, not after a failed one
 */
import type { FaceStatus } from '../api/types';

export type FaceSetup = 'ready' | 'setup' | 'redo';

export function faceSetup(face: FaceStatus): FaceSetup {
  if (face.status !== 'enrolled') return 'setup';
  return face.needsReenrol ? 'redo' : 'ready';
}
