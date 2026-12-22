/** When "Send to…" may open (src/share/useShareIn.ts): signed in, unlocked, once. */

let mockWaiting: unknown[] = [];
let mockLockedNow = false;
let mockLockedDrawn = false;
const mockPush = jest.fn();
const mockEffects: (() => unknown)[] = [];
jest.mock('react', () => ({ ...jest.requireActual('react'), useState: (v: unknown) => [v, () => undefined], useEffect: (f: () => unknown) => void mockEffects.push(f) }));
jest.mock('react-native', () => ({ Platform: { OS: 'android' }, AppState: { addEventListener: () => ({ remove() {} }) }, Linking: { addEventListener: () => ({ remove() {} }) } }));
jest.mock('expo-router', () => ({ router: { push: (...a: unknown[]) => mockPush(...a) } }));
jest.mock('expo-sharing', () => ({ getSharedPayloads: () => mockWaiting, clearSharedPayloads: () => { mockWaiting = []; } }));
jest.mock('../src/lib/nativeModule', () => ({ hasNativeModule: () => true }));
jest.mock('../src/settings/AppLock', () => ({ useAppLocked: () => mockLockedDrawn, isAppLocked: () => mockLockedNow }));

import { clearShare, setShareOpen, useShareIn } from '../src/share/useShareIn';

const draw = (signedIn: boolean) => {
  mockEffects.length = 0;
  useShareIn(signedIn);
  mockEffects.forEach((f) => f());
};
beforeEach(() => {
  mockPush.mockClear();
  setShareOpen(false);
  mockWaiting = [{ value: 'hi', shareType: 'text' }];
  mockLockedNow = mockLockedDrawn = false;
});

test('nothing shared → nothing opens', () => {
  mockWaiting = [];
  draw(true);
  expect(mockPush).not.toHaveBeenCalled();
});
test('waits for sign-in, then opens once', () => {
  draw(false);
  expect(mockPush).not.toHaveBeenCalled();
  draw(true);
  draw(true);
  expect(mockPush).toHaveBeenCalledTimes(1);
  expect(mockPush).toHaveBeenCalledWith('/share');
});
test('waits behind the app lock, even when the lock went up in this very pass', () => {
  mockLockedNow = true; // useAppLocked still says "no" for this draw
  draw(true);
  mockLockedDrawn = true;
  draw(true);
  expect(mockPush).not.toHaveBeenCalled();
  mockLockedNow = mockLockedDrawn = false;
  draw(true);
  expect(mockPush).toHaveBeenCalledTimes(1);
});
test('cancelled → coming back to the app does not ask again', () => {
  draw(true);
  clearShare();
  setShareOpen(false);
  draw(true);
  expect(mockPush).toHaveBeenCalledTimes(1);
});
