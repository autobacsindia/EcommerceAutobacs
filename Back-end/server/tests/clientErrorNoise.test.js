/**
 * Browser-noise classification (utils/clientErrorNoise.js). Every NOISE case below
 * is a real sample from the live Website errors page (Nov 2026); every KEEP case is
 * something that must stay an open error.
 */
import { classifyNoise, NOISE_RULES, stackHasOurCode, thrownByInAppBrowser } from '../utils/clientErrorNoise.js';

const OUR_FRAME = '    at onClick (https://www.autobacsindia.com/_next/static/chunks/app/products/page-1a2b3c.js:1:2345)';

describe('classifyNoise — live samples that are NOT our code', () => {
  test.each([
    ['crypto-wallet', "undefined is not an object (evaluating 'window.ethereum.selectedAddress = undefined')",
      'global code@https://www.autobacsindia.com/products/[token]:1:16'],
    ['ios-in-app-browser', "TypeError: undefined is not an object (evaluating 'window.webkit.messageHandlers')", ''],
    ['ios-in-app-browser', "undefined is not an object (evaluating 'window.webkit.messageHandlers')",
      'sendDataToNative@https://www.autobacsindia.com/categories/accessories:1:1142\nsendPageHideMessage@https://www.autobacsindia.com/categories/accessories:1:3712'],
    ['ios-in-app-browser', "Can't find variable: __firefox__", 'global code@https://www.autobacsindia.com/products/[token]:1:12'],
    ['ios-in-app-browser', 'WebViewJavascriptBridge is not defined', 'ReferenceError: WebViewJavascriptBridge is not defined\n    at <anonymous>:1:5803'],
    ['android-in-app-browser', 'Error invoking postMessage: Java object is gone',
      'Error: Error invoking postMessage: Java object is gone\n    at sendDataToNative (iabjs://[token]:1:11722)'],
    ['android-in-app-browser', 'Error invoking postMessage: Java exception was raised during method invocation', ''],
    ['android-in-app-browser', 'Error invoking [token]: Java object is gone', 'Error: Error invoking [token]: Java object is gone\n    at h (<anonymous>:1:2716)'],
    ['android-in-app-browser', 'something else', 'Error\n    at x (iabjs://abc:1:1)'],
    ['safari-extension', 'undefined is not an object (evaluating \'response["background_response:enabled"]\')',
      'onResponse@webkit-masked-url://hidden/:25:17'],
    ['safari-extension', 'anything', 'f@webkit-masked-url://hidden/:1:1'],
    ['link-scanner', 'Object Not Found Matching Id:1, MethodName:update, ParamCount:4', ''],
  ])('%s: %s', (rule, message, stack) => {
    expect(classifyNoise({ message, stack })).toBe(rule);
    expect(NOISE_RULES[rule]).toEqual(expect.any(String));
  });
});

describe('classifyNoise — stays an open error', () => {
  test.each([
    ['a noise message with OUR code in the stack', "undefined is not an object (evaluating 'window.ethereum.x')", `TypeError\n${OUR_FRAME}`],
    ['Java bridge message thrown through our bundle', 'Error invoking postMessage: Java object is gone', `Error\n${OUR_FRAME}`],
    ['the PostHog SyntaxError', 'Invalid or unexpected token', ''],
    ['a hydration error', 'Minified React error #418; visit https://react.dev/errors/418', 'rD@https://www.autobacsindia.com/_next/static/chunks/4bd1b696.js:1:35068'],
    ['a chunk failure', 'Loading chunk 20595 failed.', ''],
    ['a timeout', 'Request timeout exceeded after 30000ms.', ''],
    ['"Load failed" (could be our fetch)', 'Load failed', ''],
    ['a message that only mentions ethereum in passing', 'ethereum price feed failed', ''],
    ['link-scanner text inside a longer, different message', 'Checkout: Object Not Found Matching Id:1, MethodName:update, ParamCount:4 while paying', ''],
    ['empty input', undefined, undefined],
  ])('%s', (_label, message, stack) => {
    expect(classifyNoise({ message, stack })).toBeNull();
  });

  test('stackHasOurCode', () => {
    expect(stackHasOurCode(OUR_FRAME)).toBe(true);
    expect(stackHasOurCode('at x (iabjs://abc:1:1)')).toBe(false);
    expect(stackHasOurCode(null)).toBe(false);
  });
});

describe('classifyNoise — the in-app browser\'s own script, called through our Sentry wrapper', () => {
  // Live sample, 28 Dec 2026: Sentry's timer wrapper (in our bundle) is the outermost caller.
  const WRAPPER = '    at o (https://www.autobacsindia.com/_next/static/chunks/47561-2cd887f9afdec085.js?[query]:1:90416)';
  const message = 'Error invoking postMessage: Java object is gone';
  const IAB = '    at sendDataToNative (iabjs://[token]:1:11722)\n    at sendBeforeUnloadMessage (iabjs://[token]:1:15376)';

  test('is filtered', () => {
    expect(classifyNoise({ message, stack: `Error: ${message}\n${IAB}\n${WRAPPER}` })).toBe('android-in-app-browser');
  });

  test('our own code failing when the app calls it stays open', () => {
    const stack = `TypeError: x is undefined\n${OUR_FRAME}\n${IAB}`;
    expect(thrownByInAppBrowser(stack)).toBe(false);
    expect(classifyNoise({ message: 'x is undefined', stack })).toBeNull();
  });

  test('an iabjs address in the message alone does not count', () => {
    expect(thrownByInAppBrowser(`Error: failed at iabjs\n${OUR_FRAME}`)).toBe(false);
    expect(thrownByInAppBrowser(undefined)).toBe(false);
  });
});

describe('classifyNoise — customer choices are not website errors', () => {
  test('closing the payment window is filtered (still counted, and in the payment funnel)', () => {
    expect(classifyNoise({ feature: 'payment', step: 'dismissed', message: 'Customer closed the payment window before paying' }))
      .toBe('customer-choice');
    expect(NOISE_RULES['customer-choice']).toEqual(expect.any(String));
  });

  test.each(['payment-failed', 'verify', 'open', 'gateway-load', '', undefined])(
    'a real payment problem (step %p) is never hidden',
    (step) => {
      expect(classifyNoise({ feature: 'payment', step, message: 'Payment failed: debit_instrument_blocked' })).toBeNull();
    },
  );

  test('"dismissed" on another feature is not a customer choice', () => {
    expect(classifyNoise({ feature: 'checkout', step: 'dismissed', message: 'x' })).toBeNull();
  });
});
