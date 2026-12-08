import { backoffMs, SseParser, openStream } from '../src/live/sse';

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

describe('a stream that goes silent', () => {
  class FakeXhr {
    static last: FakeXhr;
    status = 200;
    readyState = 1;
    responseText = '';
    aborted = false;
    onprogress: (() => void) | null = null;
    onreadystatechange: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor() {
      FakeXhr.last = this;
    }
    open() {}
    setRequestHeader() {}
    send() {}
    abort() {
      this.aborted = true;
    }
    feed(text: string) {
      this.responseText += text;
      this.onprogress?.();
    }
  }
  const real = globalThis.XMLHttpRequest;
  beforeEach(() => {
    jest.useFakeTimers();
    (globalThis as { XMLHttpRequest: unknown }).XMLHttpRequest = FakeXhr;
  });
  afterEach(() => {
    jest.useRealTimers();
    (globalThis as { XMLHttpRequest: unknown }).XMLHttpRequest = real;
  });

  test('no bytes for the silence limit → ended once as a network drop, connection closed', () => {
    const onEnd = jest.fn();
    openStream('https://api.test/chat/stream', {}, () => {}, onEnd, 70_000);
    jest.advanceTimersByTime(69_000);
    expect(onEnd).not.toHaveBeenCalled();
    jest.advanceTimersByTime(2_000);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledWith(0);
    expect(FakeXhr.last.aborted).toBe(true);
    jest.advanceTimersByTime(200_000);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  test('heartbeats keep it open for as long as they arrive', () => {
    const onEnd = jest.fn();
    const events: unknown[] = [];
    openStream('https://api.test/chat/stream', {}, (e) => events.push(e), onEnd, 70_000);
    for (let i = 0; i < 10; i += 1) {
      jest.advanceTimersByTime(25_000);
      FakeXhr.last.feed('data: {"type":"heartbeat"}\n\n');
    }
    expect(onEnd).not.toHaveBeenCalled();
    expect(events).toHaveLength(10);
  });

  test('closed by the app: the watchdog is cancelled and nothing is reported', () => {
    const onEnd = jest.fn();
    const h = openStream('https://api.test/chat/stream', {}, () => {}, onEnd, 70_000);
    h.close();
    jest.advanceTimersByTime(500_000);
    expect(onEnd).not.toHaveBeenCalled();
  });
});
