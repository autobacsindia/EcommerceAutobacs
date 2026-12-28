/**
 * "Browser noise": errors that customers' own browsers, apps and extensions throw on
 * our pages, which no change to our code can fix. They are still RECORDED and
 * COUNTED (status `noise`, the "Filtered" tab on Website errors) — just kept out of
 * the Open list so every row there is something we can act on.
 *
 * The safety rule: an error is noise only if (a) its message or stack matches a known
 * outside source below AND (b) no stack frame points into our own bundles (`/_next/`).
 * If our code is anywhere in the stack, it stays an ordinary open error, whatever the
 * message says. One exception: an error THROWN inside the Instagram/Facebook app's own
 * script (its innermost frame is `iabjs://`). Sentry wraps timers and listeners, so our
 * bundle appears as the outermost caller of code that is not ours; from 18 Dec 2026 that
 * put hundreds of these in Open.
 *
 * Classified on the SERVER (not only in the browser) so tabs still running an older
 * storefront build are covered too, and so the counts are kept.
 *
 * Pure functions: no I/O.
 */

/** Rule id → plain-English source, shown on the Website errors page. */
export const NOISE_RULES = Object.freeze({
  'crypto-wallet': 'A crypto-wallet app or extension (window.ethereum)',
  'ios-in-app-browser': 'An iPhone app\'s built-in browser (Instagram, Facebook, Firefox …)',
  'android-in-app-browser': 'An Android app\'s built-in browser (Instagram, Facebook …)',
  'safari-extension': 'A Safari extension on the shopper\'s device',
  'link-scanner': 'An email link scanner (Outlook / Bing safe-links)',
  'customer-choice': 'The customer closed the payment window (counted in the payment funnel, not an error)',
});
export const NOISE_RULE_IDS = Object.freeze(Object.keys(NOISE_RULES));

/**
 * Each rule: what in the message (and/or stack) identifies the outside source.
 * Keep these narrow — a broad pattern would hide a real bug of ours.
 */
const RULES = [
  // Wallet apps (Trust, MetaMask mobile …) inject a script that writes
  // window.ethereum.selectedAddress before the wallet object exists.
  { id: 'crypto-wallet', message: /\bwindow\.ethereum\b/ },
  // iOS in-app browsers post page events to the native app through WKWebView's
  // window.webkit.messageHandlers, which isn't there in some app states;
  // Firefox for iOS injects __firefox__; WebViewJavascriptBridge is a common iOS/
  // Android hybrid-app bridge.
  { id: 'ios-in-app-browser', message: /\bwindow\.webkit\.messageHandlers\b|\b__firefox__\b|\bWebViewJavascriptBridge\b/ },
  // Android in-app browsers (Instagram, Facebook) call into a Java object the app
  // has already torn down: "Error invoking postMessage: Java object is gone".
  { id: 'android-in-app-browser', message: /\bError invoking \S+: Java (object is gone|exception was raised)/i },
  { id: 'android-in-app-browser', stack: /\biabjs:\/\// },
  // Safari hides extension script URLs as webkit-masked-url://hidden/.
  { id: 'safari-extension', message: /background_response:enabled/ },
  { id: 'safari-extension', stack: /\bwebkit-masked-url:\/\// },
  // Microsoft's link scanners open emailed links in a headless browser and throw
  // this from their own automation layer.
  { id: 'link-scanner', message: /^(Error: )?Object Not Found Matching Id:\d+, MethodName:\w+, ParamCount:\d+$/ },
];

/** True when any stack frame is one of our own bundled files. */
export function stackHasOurCode(stack) {
  return /\/_next\//.test(String(stack || ''));
}

/** True when the innermost frame, the code that threw, is the in-app browser's own script. */
export function thrownByInAppBrowser(stack) {
  // Chrome puts the message first ("Error: …"), so take the first line that has a location.
  const top = String(stack || '').split('\n').find((line) => /:\/\/|<anonymous>/.test(line));
  return /\biabjs:\/\//.test(top || '');
}

/**
 * Reports of something the CUSTOMER chose, matched by feature + step exactly. They
 * are kept for the funnel numbers but are not website errors. Only `dismissed` is
 * here: a failed, declined or unverified payment (`payment-failed`, `verify`, `open`,
 * `gateway-load` …) is a real problem and always stays open.
 */
const CUSTOMER_CHOICE_STEPS = Object.freeze({ payment: ['dismissed'] });

/**
 * The noise rule this report matches, or null for an ordinary error.
 * @param {{ message?: string, stack?: string, feature?: string, step?: string }} report
 * @returns {string|null}
 */
export function classifyNoise({ message, stack, feature, step } = {}) {
  if (feature && CUSTOMER_CHOICE_STEPS[feature]?.includes(step)) return 'customer-choice';
  const msg = String(message || '');
  const stk = String(stack || '');
  if (thrownByInAppBrowser(stk)) return 'android-in-app-browser';
  if (stackHasOurCode(stk)) return null;
  for (const rule of RULES) {
    if (rule.message && rule.message.test(msg)) return rule.id;
    if (rule.stack && rule.stack.test(stk)) return rule.id;
  }
  return null;
}
