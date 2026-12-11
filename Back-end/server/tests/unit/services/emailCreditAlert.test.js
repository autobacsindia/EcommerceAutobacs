import { jest } from '@jest/globals';

// ZeptoMail out of credit (2026-12-10 outage): the send must stop retrying at once
// and raise ONE alert outside email, not one per failed send.
const {
  isCreditExhausted, raiseCreditExhaustedAlert, resetCreditAlertMemory,
  ALERT_KEY, ALERT_TTL_SECONDS, CREDIT_EXHAUSTED_CODE,
  markCreditExhausted, clearCreditExhausted, getEmailCreditStatus, resetCreditStateMemory,
  STATE_KEY, STATE_TTL_SECONDS,
} = await import('../../../services/email/creditAlert.js');
const { default: emailHandler } = await import('../../../services/emailHandler.js');
const { ZeptoMailClient } = await import('../../../services/email/zeptomailClient.js');

const CREDIT_BODY = {
  error: { code: 'TM_5001', message: 'Resource Limit Exhausted.', details: [{ code: 'TM_5001', message: 'Credit exhausted' }] },
};
const response = (status, body) => ({
  status, ok: status >= 200 && status < 300, json: () => Promise.resolve(body),
});
const fakeSentry = () => {
  const scope = { setLevel: jest.fn(), setFingerprint: jest.fn(), setTag: jest.fn(), setContext: jest.fn() };
  return { scope, withScope: jest.fn((fn) => fn(scope)), captureMessage: jest.fn() };
};
/** Minimal Redis SET NX EX. */
const fakeRedis = () => {
  const store = new Map();
  return {
    store,
    set: jest.fn(async (key, value, nx, ex, ttl) => {
      if (store.has(key)) return null;
      store.set(key, { value, ttl });
      return 'OK';
    }),
  };
};

beforeEach(() => { resetCreditAlertMemory(); resetCreditStateMemory(); });

describe('isCreditExhausted', () => {
  test('matches the ZeptoMail code or the message, nothing else', () => {
    expect(isCreditExhausted({ code: CREDIT_EXHAUSTED_CODE })).toBe(true);
    expect(isCreditExhausted(new Error('Resource Limit Exhausted.: Credit exhausted'))).toBe(true);
    expect(isCreditExhausted(Object.assign(new Error('Invalid recipient'), { code: 'TM_4001' }))).toBe(false);
    expect(isCreditExhausted(Object.assign(new Error('Service unavailable'), { statusCode: 503 }))).toBe(false);
    expect(isCreditExhausted(null)).toBe(false);
  });
});

describe('raiseCreditExhaustedAlert', () => {
  test('alerts once per window across instances (Redis), with a fixed Sentry fingerprint', async () => {
    const redis = fakeRedis();
    const sentry = fakeSentry();
    const log = jest.fn();
    const error = Object.assign(new Error('Resource Limit Exhausted.: Credit exhausted'), { code: 'TM_5001', statusCode: 500 });

    expect(await raiseCreditExhaustedAlert({ error, deps: { redis, sentry, log } })).toBe(true);
    expect(await raiseCreditExhaustedAlert({ error, deps: { redis, sentry, log } })).toBe(false);

    expect(redis.store.get(ALERT_KEY).ttl).toBe(ALERT_TTL_SECONDS);
    expect(sentry.captureMessage).toHaveBeenCalledTimes(1);
    expect(sentry.scope.setLevel).toHaveBeenCalledWith('fatal');
    expect(sentry.scope.setFingerprint).toHaveBeenCalledWith(['zeptomail-credit-exhausted']);
    expect(log).toHaveBeenCalledTimes(1);
    expect(log.mock.calls[0][0]).toMatch(/^\[OpsAlert\] ZeptoMail credit exhausted/);
  });

  test('Redis down: falls back to this process, still once per hour, alerts again after it', async () => {
    const sentry = fakeSentry();
    const log = jest.fn();
    const brokenRedis = { set: jest.fn().mockRejectedValue(new Error('ECONNREFUSED')) };
    const t0 = 1_000_000;

    expect(await raiseCreditExhaustedAlert({ now: t0, deps: { redis: brokenRedis, sentry, log } })).toBe(true);
    expect(await raiseCreditExhaustedAlert({ now: t0 + 60_000, deps: { redis: null, sentry, log } })).toBe(false);
    expect(await raiseCreditExhaustedAlert({ now: t0 + ALERT_TTL_SECONDS * 1000 + 1, deps: { redis: null, sentry, log } })).toBe(true);
    expect(sentry.captureMessage).toHaveBeenCalledTimes(2);
  });

  test('never throws, even when Sentry does', async () => {
    const sentry = { withScope: () => { throw new Error('sentry down'); } };
    await expect(raiseCreditExhaustedAlert({ deps: { redis: null, sentry, log: jest.fn() } })).resolves.toBe(false);
  });
});

describe('emailHandler with ZeptoMail out of credit', () => {
  const saved = { isEnabled: emailHandler.isEnabled, client: emailHandler.client, fromEmail: emailHandler.fromEmail };
  afterAll(() => Object.assign(emailHandler, saved));

  test('one attempt per send (no pointless retries), failure returned, one alert for many sends', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response(500, CREDIT_BODY));
    Object.assign(emailHandler, {
      isEnabled: true,
      fromEmail: 'noreply@autobacsindia.com',
      client: new ZeptoMailClient({ token: 'test-token', fetchImpl }),
    });
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    const first = await emailHandler.sendEmail({ to: 'buyer@example.com', subject: 's', text: 't' });
    const second = await emailHandler.sendEmail({ to: 'other@example.com', subject: 's', text: 't' });
    await new Promise((r) => setImmediate(r)); // the alert is fire-and-forget

    expect(fetchImpl).toHaveBeenCalledTimes(2); // not 6
    expect(first).toMatchObject({ success: false, retryable: false, providerErrorCode: 'TM_5001' });
    expect(second).toMatchObject({ success: false, retryable: false });
    const alerts = errSpy.mock.calls.filter(([m]) => String(m).startsWith('[OpsAlert]'));
    expect(alerts).toHaveLength(1);
    errSpy.mockRestore();
  });

  test('an ordinary 503 still retries and raises no alert', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(response(503, { error: { code: 'TM_3301', message: 'busy' } }));
    Object.assign(emailHandler, { isEnabled: true, client: new ZeptoMailClient({ token: 't', fetchImpl }), retryDelay: 1 });
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    const res = await emailHandler.sendEmail({ to: 'buyer@example.com', subject: 's', text: 't' });
    await new Promise((r) => setImmediate(r));

    expect(res.success).toBe(false);
    expect(fetchImpl).toHaveBeenCalledTimes(emailHandler.retryAttempts);
    expect(errSpy.mock.calls.filter(([m]) => String(m).startsWith('[OpsAlert]'))).toHaveLength(0);
    errSpy.mockRestore();
  });
});

/** Minimal Redis GET / SET EX / DEL for the banner state. */
const stateRedis = () => {
  const store = new Map();
  return {
    store,
    get: jest.fn(async (k) => store.get(k)?.value ?? null),
    set: jest.fn(async (k, value, ex, ttl) => { store.set(k, { value, ttl }); return 'OK'; }),
    del: jest.fn(async (k) => (store.delete(k) ? 1 : 0)),
  };
};

describe('banner state: emails failing for lack of credit', () => {
  test('off by default', async () => {
    expect(await getEmailCreditStatus({ deps: { redis: stateRedis() } }))
      .toEqual({ creditExhausted: false, since: null, lastFailureAt: null });
  });

  test('on after a failure, keeps the FIRST failure time, expires with a TTL, off after a success', async () => {
    const redis = stateRedis();
    const t0 = Date.parse('2026-12-11T03:00:00Z');
    await markCreditExhausted({ now: t0, deps: { redis } });
    await markCreditExhausted({ now: t0 + 60_000, deps: { redis } });
    expect(redis.store.get(STATE_KEY).ttl).toBe(STATE_TTL_SECONDS);

    const on = await getEmailCreditStatus({ now: t0 + 120_000, deps: { redis } });
    expect(on).toEqual({
      creditExhausted: true,
      since: new Date(t0).toISOString(),
      lastFailureAt: new Date(t0 + 60_000).toISOString(),
    });

    await clearCreditExhausted({ deps: { redis } });
    expect((await getEmailCreditStatus({ deps: { redis } })).creditExhausted).toBe(false);
  });

  test('a stale entry older than the TTL does not show (belt and braces over Redis expiry)', async () => {
    const redis = stateRedis();
    const t0 = Date.parse('2026-12-01T00:00:00Z');
    await markCreditExhausted({ now: t0, deps: { redis } });
    const later = t0 + (STATE_TTL_SECONDS + 1) * 1000;
    expect((await getEmailCreditStatus({ now: later, deps: { redis } })).creditExhausted).toBe(false);
  });

  test('works without Redis (per-process memory) and never throws when Redis errors', async () => {
    await markCreditExhausted({ deps: { redis: null } });
    expect((await getEmailCreditStatus({ deps: { redis: null } })).creditExhausted).toBe(true);
    await clearCreditExhausted({ deps: { redis: null } });
    expect((await getEmailCreditStatus({ deps: { redis: null } })).creditExhausted).toBe(false);

    const broken = { get: jest.fn().mockRejectedValue(new Error('down')), set: jest.fn().mockRejectedValue(new Error('down')), del: jest.fn().mockRejectedValue(new Error('down')) };
    await expect(markCreditExhausted({ deps: { redis: broken } })).resolves.toBeUndefined();
    await expect(clearCreditExhausted({ deps: { redis: broken } })).resolves.toBe(true);
    await expect(getEmailCreditStatus({ deps: { redis: broken } })).resolves.toMatchObject({ creditExhausted: false });
  });
});

describe('emailHandler drives the banner state', () => {
  const saved = { isEnabled: emailHandler.isEnabled, client: emailHandler.client, fromEmail: emailHandler.fromEmail };
  afterAll(() => Object.assign(emailHandler, saved));

  test('a credit-exhausted send turns it on; the next good send turns it off', async () => {
    const fetchImpl = jest.fn()
      .mockResolvedValueOnce(response(500, CREDIT_BODY))
      .mockResolvedValueOnce(response(200, { request_id: 'r1', data: [] }));
    Object.assign(emailHandler, {
      isEnabled: true,
      fromEmail: 'noreply@autobacsindia.com',
      client: new ZeptoMailClient({ token: 't', fetchImpl }),
    });
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});

    await emailHandler.sendEmail({ to: 'buyer@example.com', subject: 's', text: 't' });
    await new Promise((r) => setImmediate(r));
    expect((await getEmailCreditStatus({ deps: { redis: null } })).creditExhausted).toBe(true);

    const ok = await emailHandler.sendEmail({ to: 'buyer@example.com', subject: 's', text: 't' });
    await new Promise((r) => setImmediate(r));
    expect(ok.success).toBe(true);
    expect((await getEmailCreditStatus({ deps: { redis: null } })).creditExhausted).toBe(false);
    errSpy.mockRestore();
    logSpy.mockRestore();
  });
});
