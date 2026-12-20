/** Razorpay WebView: the page, its messages, and which links leave the WebView. Run: npm test */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { intentToSchemeUrl, parsePaymentMessage, razorpayPage, routePaymentUrl } from '../razorpayPage.ts';

test('page carries the server amount, asks for UPI app buttons, and cannot be broken out of', () => {
  const html = razorpayPage({ key: 'rzp_test_x', orderId: 'order_1', amount: 249900, name: '</script><b>x', email: 'a@b.c', phone: '9' });
  assert.match(html, /webview_intent: true/);
  assert.match(html, /"amount":249900/);
  assert.ok(!html.includes('</script><b>'), 'a name must not close the script block');
  assert.match(html, /\\u003c\/script>/);
});

test('messages: only the three known shapes are read', () => {
  assert.deepEqual(parsePaymentMessage('{"type":"cancelled"}'), { type: 'cancelled' });
  assert.deepEqual(parsePaymentMessage('{"type":"failed"}'), { type: 'failed', message: 'Payment failed' });
  assert.deepEqual(parsePaymentMessage('{"type":"failed","message":"Bank declined"}'), { type: 'failed', message: 'Bank declined' });
  assert.deepEqual(
    parsePaymentMessage(JSON.stringify({ type: 'paid', response: { razorpay_payment_id: 'pay_1', razorpay_signature: 's', n: 3 } })),
    { type: 'paid', response: { razorpay_payment_id: 'pay_1', razorpay_signature: 's' } },
  );
  for (const raw of ['', 'nope', 'null', '{"type":"paid"}', '{"type":"other"}', '[1]']) assert.equal(parsePaymentMessage(raw), null, raw);
});

test('web pages stay in the WebView; app links go to the phone', () => {
  for (const u of ['https://api.razorpay.com/v1/x', 'http://bank.example/3ds', 'about:blank', 'data:text/html,x', 'blob:https://x/1']) {
    assert.deepEqual(routePaymentUrl(u), { kind: 'webview' }, u);
  }
  assert.deepEqual(routePaymentUrl('upi://pay?pa=x@ybl&am=10'), { kind: 'external', url: 'upi://pay?pa=x@ybl&am=10' });
  assert.deepEqual(routePaymentUrl('phonepe://pay?x=1'), { kind: 'external', url: 'phonepe://pay?x=1' });
  assert.deepEqual(
    routePaymentUrl('intent://pay?pa=x@okaxis&am=10#Intent;scheme=upi;package=com.google.android.apps.nbu.paisa.user;end'),
    { kind: 'external', url: 'upi://pay?pa=x@okaxis&am=10' },
  );
});

test('intent:// without a usable scheme is left as it is', () => {
  assert.equal(intentToSchemeUrl('intent://pay?x=1#Intent;package=a.b;end'), 'intent://pay?x=1#Intent;package=a.b;end');
  assert.equal(intentToSchemeUrl('intent://pay#Intent;scheme=bad scheme;end'), 'intent://pay#Intent;scheme=bad scheme;end');
  assert.equal(intentToSchemeUrl('upi://pay'), 'upi://pay');
  assert.equal(intentToSchemeUrl('INTENT://p#Intent;scheme=tez;end'), 'tez://p');
});
