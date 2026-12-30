import { hydrationClues, isHydrationError } from '../ClientErrorReporter';

// React #418 on /products is the most-reported website error and only happens on
// iPhone browsers / in-app browsers. The report now says what the browser had
// changed on the page, so the cause can be read off the Website errors page.
describe('isHydrationError', () => {
  it('matches the production and development hydration messages', () => {
    expect(isHydrationError('Minified React error #418; visit https://react.dev/errors/418?args[]=text')).toBe(true);
    expect(isHydrationError('Minified React error #423; visit https://react.dev/errors/423')).toBe(true);
    expect(isHydrationError("Hydration failed because the server rendered HTML didn't match the client.")).toBe(true);
  });

  it('leaves every other error alone', () => {
    expect(isHydrationError('Minified React error #4180')).toBe(false);
    expect(isHydrationError('Minified React error #310')).toBe(false);
    expect(isHydrationError('Loading chunk 37861 failed.')).toBe(false);
    expect(isHydrationError(undefined)).toBe(false);
  });
});

describe('hydrationClues', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    document.documentElement.className = '';
  });

  it('an untouched page reports nothing unusual', () => {
    document.body.innerHTML = '<p>Call us</p><a href="tel:+911234567890">Call</a>';
    expect(hydrationClues()).toMatchObject({ annotations: 0, detectorLinks: 0, translated: 'no', queryChanged: 'no' });
  });

  it('counts what Chrome on iPhone and Safari inject into the text', () => {
    document.body.innerHTML =
      '<p>Delivered by <chrome_annotation>Tue 8 Dec</chrome_annotation> or <chrome_annotation>Fri 11 Dec</chrome_annotation></p>' +
      '<p><a href="tel:98954" x-apple-data-detectors="true">98954 13505</a></p>';
    expect(hydrationClues()).toMatchObject({ annotations: 2, detectorLinks: 1 });
  });

  it('spots a translated page', () => {
    document.documentElement.className = 'sh-theme translated-ltr';
    expect(hydrationClues().translated).toBe('yes');
    document.documentElement.className = '';
    document.body.innerHTML = '<font style="vertical-align: inherit;">Todos los productos</font>';
    expect(hydrationClues().translated).toBe('yes');
  });

  it('says when the ?query changed after the page loaded, without sending the query', () => {
    const win = { location: { search: '?fbclid=abc' }, performance: { now: () => 1234.6 } } as unknown as Window;
    const clues = hydrationClues(document, win);
    expect(clues.queryChanged).toBe('yes');
    expect(clues.msSinceLoad).toBe(1235);
    expect(JSON.stringify(clues)).not.toContain('fbclid');
  });

  it('sends only counts and yes/no, under keys the backend keeps', () => {
    const clues = hydrationClues();
    // Mirrors BLOCKED_CONTEXT_KEY in Back-end/server/utils/clientErrorScrub.js.
    const blocked = /name|email|phone|mobile|contact|address|pass|secret|token|key|sig|otp|card|cvv|upi|vpa|gstin|file|cookie|auth|session/i;
    expect(Object.keys(clues).filter((k) => blocked.test(k))).toEqual([]);
    // script/line/col + these must fit the backend's 12-key limit.
    expect(Object.keys(clues).length + 3).toBeLessThanOrEqual(12);
    for (const v of Object.values(clues)) expect(String(v)).toMatch(/^(yes|no|none|\d+)$/);
  });
});

describe('detectorsSeen — browser-added links counted as they appear, before React re-renders', () => {
  it('counts iPhone data-detector links and Chrome annotations added after load, even once removed', async () => {
    const { detectorNodesSeen, hydrationClues: clues } = await import('../ClientErrorReporter');
    const before = detectorNodesSeen();
    const wrap = document.createElement('div');
    wrap.innerHTML = '<a x-apple-data-detectors="true" href="tel:1">2016-2023</a><chrome_annotation>9 Dec</chrome_annotation>';
    document.body.appendChild(wrap);
    await new Promise((r) => setTimeout(r, 0)); // MutationObserver callbacks are microtasks
    wrap.remove(); // React's client re-render throws these away before the error fires
    expect(detectorNodesSeen() - before).toBe(2);
    expect(clues().detectorsSeen).toBe(detectorNodesSeen());
  });
});
