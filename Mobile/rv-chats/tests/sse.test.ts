import { backoffMs, SseParser } from '../src/live/sse';

test('parses each complete event once as the response grows, across chunk splits', () => {
  const p = new SseParser();
  let full = 'data: {"type":"connected"}\n\nda';
  expect(p.push(full)).toEqual([{ type: 'connected' }]);
  full += 'ta: {"type":"message","channelId":"c1"}\n';
  expect(p.push(full)).toEqual([]);
  full += '\n';
  expect(p.push(full)).toEqual([{ type: 'message', channelId: 'c1' }]);
  expect(p.push(full)).toEqual([]);
});

test('skips malformed events and comments; restarts on a new response', () => {
  const p = new SseParser();
  expect(p.push(': ping\n\ndata: {bad\n\ndata: {"type":"heartbeat"}\n\n')).toEqual([{ type: 'heartbeat' }]);
  expect(p.push('data: {"type":"connected"}\n\n')).toEqual([{ type: 'connected' }]);
});

test('backoff grows to 30 s with jitter', () => {
  expect(backoffMs(0, () => 0.5)).toBe(1000);
  expect(backoffMs(3, () => 0.5)).toBe(8000);
  expect(backoffMs(20, () => 0.5)).toBe(30000);
  expect(backoffMs(20, () => 0)).toBe(22500);
});
