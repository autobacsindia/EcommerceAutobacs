import { httpStatusOf, isStaffPath, reportClientError, resetClientErrorReporter, setReporterViewer } from './reportClientError';
import { resetPageTranslation } from './pageTranslation';

/**
 * The storefront's error reporter. What matters: it never throws, never sends for
 * staff (pages or sessions), never sends the query string, and cannot flood.
 */

const fetchMock = jest.fn();

function setPath(path: string) {
  window.history.pushState({}, '', path);
}
const sentBodies = () => fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body));

beforeEach(() => {
  resetClientErrorReporter();
  fetchMock.mockReset().mockResolvedValue({ ok: true });
  (global as unknown as { fetch: typeof fetch }).fetch = fetchMock as unknown as typeof fetch;
  setPath('/careers');
});

describe('reportClientError', () => {
  test('sends feature, step, error details and the path WITHOUT the query string', () => {
    setPath('/checkout?token=secret&email=a@b.c');
    const err = new Error('Upload failed: HTTP 503');
    reportClientError({ feature: 'careers', step: 'file-upload', error: err, orderId: 'abc', context: { httpStatus: 503, slot: 'videoOne', empty: '', none: null } });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/v1/client-errors');
    expect(init).toMatchObject({ method: 'POST', keepalive: true, credentials: 'same-origin' });
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({
      feature: 'careers', step: 'file-upload', level: 'error', name: 'Error',
      message: 'Upload failed: HTTP 503', orderId: 'abc', context: { httpStatus: 503, slot: 'videoOne' },
    });
    expect(body.url).toBe(`${window.location.origin}/checkout`);
    expect(init.body).not.toMatch(/secret|a@b\.c/);
    expect(body.stack).toContain('Error');
  });

  test('a message without an error, and non-Error throws, are described', () => {
    reportClientError({ feature: 'payment', step: 'dismissed', level: 'warning', message: 'closed' });
    reportClientError({ feature: 'script', step: 'unhandled-rejection', error: 'plain string' });
    reportClientError({ feature: 'script', step: 'unhandled-rejection', error: { name: 'TypeError', message: 'x is undefined' } });
    expect(sentBodies().map((b) => [b.name, b.message, b.level])).toEqual([
      ['Error', 'closed', 'warning'],
      ['Error', 'plain string', 'error'],
      ['TypeError', 'x is undefined', 'error'],
    ]);
  });

  test.each(['/admin/orders', '/team', '/team/marketing/coupons', '/staff-invite/abc', '/dev/x'])('skips the staff page %s', (path) => {
    setPath(path);
    reportClientError({ feature: 'script', error: new Error('x') });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test.each(['staff', 'admin'])('skips a signed-in %s on a customer page', (role) => {
    setReporterViewer(role);
    reportClientError({ feature: 'payment', error: new Error('x') });
    expect(fetchMock).not.toHaveBeenCalled();
    setReporterViewer('customer');
    reportClientError({ feature: 'payment', error: new Error('x') });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('noise and browser-extension errors are ignored', () => {
    reportClientError({ feature: 'script', message: 'Script error.' });
    reportClientError({ feature: 'script', message: 'ResizeObserver loop completed with undelivered notifications.' });
    const abort = new Error('aborted'); abort.name = 'AbortError';
    reportClientError({ feature: 'script', error: abort });
    const ext = new Error('boom'); ext.stack = 'Error: boom\n at x (chrome-extension://abc/content.js:1:1)';
    reportClientError({ feature: 'script', error: ext });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('in-app browser bridge errors are SENT, so the server can file them under Filtered and count them', () => {
    reportClientError({ feature: 'script', message: 'Error invoking postMessage: Java object is gone' });
    reportClientError({ feature: 'script', message: 'WebViewJavascriptBridge is not defined' });
    const iab = new Error('bridge'); iab.stack = 'Error: bridge\n    at sendDataToNative (iabjs://abc:1:11722)';
    reportClientError({ feature: 'script', error: iab });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  test('a failed script download that the auto-reload will fix is not sent; one the reload did not fix is', () => {
    window.sessionStorage.clear();
    const chunk = Object.assign(new Error('Loading chunk 20595 failed.'), { name: 'ChunkLoadError' });
    reportClientError({ feature: 'page-crash', step: 'route-error', error: chunk });
    expect(fetchMock).not.toHaveBeenCalled();
    // The tab already reloaded a moment ago: this failure is what the customer sees.
    window.sessionStorage.setItem('chunk-reload-at', String(Date.now() - 1000));
    reportClientError({ feature: 'page-crash', step: 'route-error', error: chunk });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    window.sessionStorage.clear();
  });

  test('the same error is sent once per 30 seconds, and at most 15 per page load', () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    try {
      for (let i = 0; i < 5; i += 1) reportClientError({ feature: 'script', message: 'same' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      now.mockReturnValue(1_000_000 + 31_000);
      reportClientError({ feature: 'script', message: 'same' });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      for (let i = 0; i < 40; i += 1) reportClientError({ feature: 'script', message: `different ${i}` });
      expect(fetchMock).toHaveBeenCalledTimes(15);
    } finally {
      now.mockRestore();
    }
  });

  test('never throws: a fetch that throws or rejects is swallowed', async () => {
    fetchMock.mockImplementationOnce(() => { throw new Error('sync boom'); });
    expect(() => reportClientError({ feature: 'script', message: 'a' })).not.toThrow();
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    expect(() => reportClientError({ feature: 'script', message: 'b' })).not.toThrow();
    await Promise.resolve();
    // An error whose getters throw is survived too.
    const evil = { get message() { throw new Error('getter'); } };
    expect(() => reportClientError({ feature: 'script', error: evil })).not.toThrow();
  });

  test('long fields are capped before sending', () => {
    const err = new Error('m'.repeat(5000)); err.stack = 's'.repeat(20000);
    reportClientError({ feature: 'script', error: err });
    const [body] = sentBodies();
    expect(body.message.length).toBe(500);
    expect(body.stack.length).toBe(4000);
  });
});

describe('helpers', () => {
  test('isStaffPath', () => {
    expect(isStaffPath('/admin')).toBe(true);
    expect(isStaffPath('/team/orders')).toBe(true);
    expect(isStaffPath('/teamwork')).toBe(false);
    expect(isStaffPath('/careers')).toBe(false);
  });

  test('httpStatusOf reads ApiError-style statuses', () => {
    expect(httpStatusOf({ status: 503 })).toBe(503);
    expect(httpStatusOf({ response: { status: 404 } })).toBe(404);
    expect(httpStatusOf(new Error('x'))).toBeUndefined();
    expect(httpStatusOf(null)).toBeUndefined();
  });
});

describe('crashes caused by the page changing behind React', () => {
  const crash = () =>
    reportClientError({
      feature: 'page-crash',
      step: 'route-error',
      error: new Error("Failed to execute 'removeChild' on 'Node': The node to be removed is not a child of this node."),
      context: { scope: 'products-listing' },
    });

  beforeEach(() => resetPageTranslation());
  afterEach(() => {
    document.documentElement.className = '';
    document.body.innerHTML = '';
    resetPageTranslation();
  });

  test('says the page was not translated, and keeps the page\'s own details', () => {
    crash();
    expect(sentBodies()[0].context).toMatchObject({ scope: 'products-listing', translated: 'no' });
    expect(typeof sentBodies()[0].context.msSinceLoad).toBe('number');
  });

  test('says when Chrome or Google Translate had rewritten the page', () => {
    document.body.innerHTML = '<p><font style="vertical-align: inherit;">Produits</font></p>';
    crash();
    expect(sentBodies()[0].context.translated).toBe('yes');
  });

  test('remembers a translation after the crash screen has replaced <html>', async () => {
    document.documentElement.className = 'translated-ltr';
    await Promise.resolve(); // the watcher runs in a microtask
    document.documentElement.className = '';
    crash();
    expect(sentBodies()[0].context.translated).toBe('yes');
  });

  test('adds nothing to other errors', () => {
    reportClientError({ feature: 'page-crash', error: new Error('x is undefined'), context: { scope: 'cart' } });
    expect(sentBodies()[0].context).toEqual({ scope: 'cart' });
  });
});
