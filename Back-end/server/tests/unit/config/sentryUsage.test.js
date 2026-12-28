/**
 * Sentry's monthly allowance is shared by real errors, so what the server sends
 * on its own must stay small: few timed requests, one client, no repeat alerts.
 */
import { jest } from '@jest/globals';

const init = jest.fn();
const isInitialized = jest.fn(() => false);
jest.unstable_mockModule('@sentry/node', () => ({ init, isInitialized }));
jest.unstable_mockModule('@sentry/profiling-node', () => ({ nodeProfilingIntegration: () => ({}) }));

const { initSentry, resolveTracesSampleRate } = await import('../../../config/sentry.js');
const { createReportThrottle } = await import('../../../utils/reportThrottle.js');

describe('resolveTracesSampleRate', () => {
  const prod = (rate) => resolveTracesSampleRate({ NODE_ENV: 'production', SENTRY_TRACES_SAMPLE_RATE: rate });

  test('production defaults to 1%', () => expect(prod(undefined)).toBe(0.01));
  test('a valid value wins, including 0 (off)', () => {
    expect(prod('0.05')).toBe(0.05);
    expect(prod('0')).toBe(0);
  });
  test.each(['', '  ', 'abc', '-1', '10'])('ignores a bad value %p', (v) => expect(prod(v)).toBe(0.01));
  test('development traces everything', () => expect(resolveTracesSampleRate({ NODE_ENV: 'development' })).toBe(1));
});

describe('initSentry', () => {
  const OLD = process.env;
  beforeEach(() => {
    init.mockClear();
    process.env = { ...OLD, NODE_ENV: 'production', SENTRY_DSN: 'https://k@o1.ingest.sentry.io/1' };
    delete process.env.SENTRY_TRACES_SAMPLE_RATE;
    delete process.env.SENTRY_ENVIRONMENT;
  });
  afterAll(() => { process.env = OLD; });

  test('starts once with the reduced rate', () => {
    isInitialized.mockReturnValueOnce(false).mockReturnValueOnce(true);
    initSentry();
    initSentry();
    expect(init).toHaveBeenCalledTimes(1);
    expect(init.mock.calls[0][0]).toMatchObject({ tracesSampleRate: 0.01, environment: 'production' });
  });
});

test('SENTRY_ENVIRONMENT names a staging server that runs NODE_ENV=production', () => {
  const old = process.env;
  process.env = { ...old, NODE_ENV: 'production', SENTRY_ENVIRONMENT: 'staging', SENTRY_DSN: 'https://k@o1.ingest.sentry.io/1' };
  init.mockClear();
  initSentry();
  process.env = old;
  expect(init.mock.calls[0][0].environment).toBe('staging');
});

describe('createReportThrottle', () => {
  test('one report per key per window', () => {
    let t = 0;
    const ok = createReportThrottle({ windowMs: 100, now: () => t });
    expect([ok('a'), ok('a'), ok('b')]).toEqual([true, false, true]);
    t = 99; expect(ok('a')).toBe(false);
    t = 100; expect(ok('a')).toBe(true);
  });
  test('forgets the oldest key when full', () => {
    const ok = createReportThrottle({ windowMs: 100, maxKeys: 2, now: () => 0 });
    ok('a'); ok('b'); ok('c');
    expect(ok('c')).toBe(false);
    expect(ok('a')).toBe(true);
  });
});
