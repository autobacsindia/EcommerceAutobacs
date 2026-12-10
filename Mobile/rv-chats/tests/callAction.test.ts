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
