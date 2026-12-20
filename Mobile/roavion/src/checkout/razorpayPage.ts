/**
 * Razorpay inside a WebView: the page we build, how its messages are read, and
 * which links leave the WebView. Pure, so it runs under `node --test`.
 *
 * Nothing here decides an amount. `amount` is what the SERVER put on the Razorpay
 * order (POST /razorpay/create-order); the page only shows Razorpay's own checkout
 * for it. The only thing the page posts back is Razorpay's payment id + signature,
 * which the server then verifies.
 */

export interface RazorpayPageOptions {
  key: string;
  /** Razorpay's order id (not ours). */
  orderId: string;
  /** Paise, exactly as the server returned it. */
  amount: number;
  name: string;
  email: string;
  phone: string;
}

/** Razorpay's own checkout page, built here so no third-party page of ours is loaded. */
export function razorpayPage(opts: RazorpayPageOptions): string {
  // `<` escaped so a name like "</script>" cannot end the script block.
  const json = JSON.stringify(opts).replace(/</g, '\\u003c');
  return `<!doctype html><html><head>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<style>html,body{margin:0;height:100%;background:#eef1f0;font-family:-apple-system,Roboto,sans-serif}
.w{display:flex;height:100%;align-items:center;justify-content:center;color:#5f6363}</style>
<script src="https://checkout.razorpay.com/v1/checkout.js"></script></head>
<body><div class="w">Opening secure payment…</div>
<script>
  var o = ${json};
  var post = function (m) { window.ReactNativeWebView.postMessage(JSON.stringify(m)); };
  try {
    var rzp = new Razorpay({
      key: o.key,
      order_id: o.orderId,
      amount: o.amount,
      currency: 'INR',
      name: 'Autobacs',
      description: 'Order payment',
      prefill: { name: o.name, email: o.email, contact: o.phone },
      theme: { color: '#0a5c33' },
      // Lets Razorpay show the UPI app buttons (GPay, PhonePe…) inside a WebView;
      // those open as intent:// / upi:// links, which routePaymentUrl hands to the phone.
      webview_intent: true,
      modal: { ondismiss: function () { post({ type: 'cancelled' }); } },
      handler: function (r) { post({ type: 'paid', response: r }); }
    });
    rzp.on('payment.failed', function (e) {
      post({ type: 'failed', message: (e && e.error && e.error.description) || 'Payment failed' });
    });
    rzp.open();
  } catch (e) { post({ type: 'failed', message: String(e && e.message || e) }); }
</script></body></html>`;
}

export type PaymentMessage =
  | { type: 'paid'; response: Record<string, string> }
  | { type: 'cancelled' }
  | { type: 'failed'; message: string };

/** Read one message from the page. Anything unexpected is ignored (null). */
export function parsePaymentMessage(raw: string): PaymentMessage | null {
  let msg: unknown;
  try {
    msg = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!msg || typeof msg !== 'object') return null;
  const m = msg as { type?: unknown; response?: unknown; message?: unknown };
  if (m.type === 'cancelled') return { type: 'cancelled' };
  if (m.type === 'failed') return { type: 'failed', message: typeof m.message === 'string' && m.message ? m.message : 'Payment failed' };
  if (m.type === 'paid' && m.response && typeof m.response === 'object') {
    const response: Record<string, string> = {};
    for (const [k, v] of Object.entries(m.response as Record<string, unknown>)) {
      if (typeof v === 'string') response[k] = v;
    }
    return { type: 'paid', response };
  }
  return null;
}

/** Schemes that stay inside the WebView (Razorpay's own pages, bank 3-D Secure pages). */
const IN_WEBVIEW = new Set(['http', 'https', 'about', 'data', 'blob']);

export type UrlRoute = { kind: 'webview' } | { kind: 'external'; url: string };

/**
 * Android's `intent://pay?pa=…#Intent;scheme=upi;package=…;end` → `upi://pay?pa=…`.
 * Returns the url unchanged when it is not an intent link or names no scheme.
 */
export function intentToSchemeUrl(url: string): string {
  if (!/^intent:\/\//i.test(url)) return url;
  const hash = url.indexOf('#Intent;');
  const body = url.slice('intent://'.length, hash === -1 ? undefined : hash);
  const params = hash === -1 ? '' : url.slice(hash + '#Intent;'.length);
  const scheme = params
    .split(';')
    .map((p) => p.trim())
    .find((p) => p.startsWith('scheme='))
    ?.slice('scheme='.length);
  return scheme && /^[a-z][a-z0-9+.-]*$/i.test(scheme) ? `${scheme}://${body}` : url;
}

/**
 * Where a link the payment page opens should go: kept in the WebView, or handed
 * to the phone (a UPI app, a bank app). Never decides anything about the money.
 */
export function routePaymentUrl(url: string): UrlRoute {
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase() ?? '';
  if (!scheme || IN_WEBVIEW.has(scheme)) return { kind: 'webview' };
  return { kind: 'external', url: intentToSchemeUrl(url) };
}
