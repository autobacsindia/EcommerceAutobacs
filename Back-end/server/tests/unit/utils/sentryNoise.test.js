import { NO_MAILBOX_ERROR, shouldReportJobFailure } from '../../../utils/jobFailureReport.js';
import { RetryLater } from '../../../services/rexa/replyService.js';
import { InstagramRetryLater } from '../../../services/instagram/autoDmService.js';
import { adminSessionContext } from '../../../utils/adminSessionContext.js';
import { PROXY_CLIENT_IP_HEADER, PROXY_KEY_HEADER } from '../../../middleware/rate-limit/trustedClient.js';

const attempt = (attemptsMade, attempts = 5) => ({ attemptsMade, opts: { attempts } });

describe('shouldReportJobFailure', () => {
  test.each([new RetryLater('busy'), new InstagramRetryLater('busy')])('a planned retry is reported only once no attempt is left: %s', (err) => {
    expect(shouldReportJobFailure(attempt(1), err)).toBe(false);
    expect(shouldReportJobFailure(attempt(4), err)).toBe(false);
    expect(shouldReportJobFailure(attempt(5), err)).toBe(true);
  });

  test('an address with no mailbox is not a failure', () => {
    expect(shouldReportJobFailure(attempt(5), new Error(`Status email failed for order 1: ${NO_MAILBOX_ERROR}`))).toBe(false);
  });

  test('any other failure is reported on every attempt, even with no job', () => {
    expect(shouldReportJobFailure(attempt(1), new Error('Razorpay refused'))).toBe(true);
    expect(shouldReportJobFailure(undefined, new Error('boom'))).toBe(true);
    expect(shouldReportJobFailure(undefined, new RetryLater('busy'))).toBe(true);
  });
});

describe('adminSessionContext', () => {
  const OLD = process.env.INTERNAL_API_KEY;
  afterEach(() => { if (OLD === undefined) delete process.env.INTERNAL_API_KEY; else process.env.INTERNAL_API_KEY = OLD; });
  const via = (edge, visitor, ua = 'Chrome', extra = {}) =>
    ({ headers: { 'cf-connecting-ip': edge, [PROXY_CLIENT_IP_HEADER]: visitor, 'user-agent': ua, ...extra } });
  const SECRET = 's'.repeat(40);
  const trusted = { [PROXY_KEY_HEADER]: SECRET };

  test('the same admin through a different web-host address is the same device', () => {
    process.env.INTERNAL_API_KEY = SECRET;
    const a = adminSessionContext(via('13.0.0.1', '49.1.1.1', 'Chrome', trusted));
    const b = adminSessionContext(via('13.0.0.2', '49.1.1.1', 'Chrome', trusted));
    expect(b).toEqual(a);
    expect(a.ip).toBe('49.1.1.1');
  });

  test('a different visitor address or browser is still noticed', () => {
    process.env.INTERNAL_API_KEY = SECRET;
    const a = adminSessionContext(via('13.0.0.1', '49.1.1.1', 'Chrome', trusted));
    expect(adminSessionContext(via('13.0.0.1', '49.9.9.9', 'Chrome', trusted)).ipHash).not.toBe(a.ipHash);
    expect(adminSessionContext(via('13.0.0.1', '49.1.1.1', 'curl', trusted)).uaHash).not.toBe(a.uaHash);
  });

  test('a typed-in address without the secret is ignored', () => {
    process.env.INTERNAL_API_KEY = SECRET;
    expect(adminSessionContext(via('13.0.0.1', '49.1.1.1')).ip).toBe('13.0.0.1');
  });
});
