/**
 * The browser Sentry entry must (1) actually call Sentry.init, (2) keep the
 * no-PII settings, and (3) expose window.Sentry for the error boundaries.
 */
const init = jest.fn();
const captureException = jest.fn();
jest.mock('@sentry/react', () => ({ init: (...a: unknown[]) => init(...a), captureException }));

describe('instrumentation-client', () => {
  const OLD_ENV = process.env;

  beforeEach(() => {
    jest.resetModules();
    init.mockClear();
    process.env = { ...OLD_ENV, NEXT_PUBLIC_SENTRY_DSN: 'https://public@example.ingest.sentry.io/1' };
    delete (window as unknown as { Sentry?: unknown }).Sentry;
  });

  afterAll(() => {
    process.env = OLD_ENV;
  });

  it('initialises Sentry in the browser with PII collection switched off', () => {
    jest.isolateModules(() => {
      require('../instrumentation-client');
    });
    expect(init).toHaveBeenCalledTimes(1);
    const opts = init.mock.calls[0][0];
    expect(opts.enabled).toBe(true);
    expect(opts.dsn).toBe('https://public@example.ingest.sentry.io/1');
    expect(opts.dataCollection).toEqual({
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
    });
    expect(opts.sendDefaultPii).not.toBe(true);
  });

  it('exposes window.Sentry so error boundaries can report', () => {
    jest.isolateModules(() => {
      require('../instrumentation-client');
    });
    const w = window as unknown as { Sentry?: { captureException: unknown } };
    expect(w.Sentry?.captureException).toBe(captureException);
  });

  it('stays disabled when no DSN is configured', () => {
    delete process.env.NEXT_PUBLIC_SENTRY_DSN;
    delete process.env.SENTRY_DSN;
    jest.isolateModules(() => {
      require('../instrumentation-client');
    });
    expect(init.mock.calls[0][0].enabled).toBe(false);
  });
});
