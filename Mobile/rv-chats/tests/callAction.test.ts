import { actionOf, createPendingCallAction, PENDING_MS } from '../src/push/callAction';

const A = 'a'.repeat(24);
const B = 'b'.repeat(24);

test('only the two call buttons count as an action (a plain tap is none)', () => {
  expect(actionOf('answer')).toBe('answer');
  expect(actionOf('decline')).toBe('decline');
  expect(actionOf('expo.modules.notifications.actions.DEFAULT')).toBeNull();
  expect(actionOf(undefined)).toBeNull();
});

test('Answer pressed with the app closed is carried out once the same call rings', () => {
  const p = createPendingCallAction(() => 0);
  p.set(A, 'answer');
  expect(p.take(A)).toBe('answer');
  expect(p.take(A)).toBeNull(); // once only
});

test('a press never answers a different call', () => {
  const p = createPendingCallAction(() => 0);
  p.set(A, 'answer');
  expect(p.take(B)).toBeNull();
  expect(p.take(A)).toBe('answer');
});

test('a stale press expires with the ring', () => {
  let now = 0;
  const p = createPendingCallAction(() => now);
  p.set(A, 'decline');
  now = PENDING_MS + 1;
  expect(p.take(A)).toBeNull();
});

test('a malformed call id or no action is ignored', () => {
  const p = createPendingCallAction(() => 0);
  p.set('../../evil', 'answer');
  p.set(A, null);
  expect(p.take(A)).toBeNull();
  expect(p.take('../../evil')).toBeNull();
});

// Bug: with the app open, the call was already ringing on screen when Answer /
// Decline was pressed on the notification. The screen only looked for a press
// when the ring began, so the press sat unused and the phone kept ringing.
describe('a press made while the call is already ringing on screen', () => {
  const CALL = 'aaaaaaaaaaaaaaaaaaaaaaaa';

  test('the ringing screen is told at once, and the press is there to take', () => {
    const p = createPendingCallAction(() => 1000);
    const heard = jest.fn();
    p.subscribe(heard);
    p.set(CALL, 'answer');
    expect(heard).toHaveBeenCalledTimes(1);
    expect(p.take(CALL)).toBe('answer');
    expect(p.take(CALL)).toBeNull(); // once only
  });

  test('a tap with no button, or a bad id, tells no one', () => {
    const p = createPendingCallAction(() => 1000);
    const heard = jest.fn();
    p.subscribe(heard);
    p.set(CALL, null);
    p.set('not-an-id', 'decline');
    expect(heard).not.toHaveBeenCalled();
  });

  test('after unsubscribing (the screen went away) nothing is called', () => {
    const p = createPendingCallAction(() => 1000);
    const heard = jest.fn();
    const off = p.subscribe(heard);
    off();
    p.set(CALL, 'decline');
    expect(heard).not.toHaveBeenCalled();
    expect(p.take(CALL)).toBe('decline');
  });
});

test('has() sees a waiting press without using it up', () => {
  let now = 0;
  const p = createPendingCallAction(() => now);
  p.set(A, 'answer');
  expect(p.has(A, 'answer')).toBe(true);
  expect(p.has(A, 'decline')).toBe(false);
  expect(p.has(B, 'answer')).toBe(false);
  expect(p.take(A)).toBe('answer');
  expect(p.has(A, 'answer')).toBe(false);
  p.set(A, 'answer');
  now = PENDING_MS + 1;
  expect(p.has(A, 'answer')).toBe(false);
});
