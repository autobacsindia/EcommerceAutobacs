import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  updatesProblem, updatesOrderFields, NO_UPDATES_CHANNEL, BAD_UPDATES_EMAIL,
  addressFromSaved, pickStartAddress, sameAddress, paymentLinkAction,
} from '../checkoutChoices.ts';

test('order updates: at least one channel; email needs a valid address', () => {
  assert.equal(updatesProblem({ whatsapp: true, email: true, emailAddress: 'a@b.in' }), null);
  assert.equal(updatesProblem({ whatsapp: false, email: false, emailAddress: 'a@b.in' }), NO_UPDATES_CHANNEL);
  assert.equal(updatesProblem({ whatsapp: true, email: true, emailAddress: 'nope' }), BAD_UPDATES_EMAIL);
  assert.equal(updatesProblem({ whatsapp: true, email: false, emailAddress: '' }), null);
});

test('order fields match the website: whatsappOptIn always sent, email only when on', () => {
  assert.deepEqual(updatesOrderFields({ whatsapp: true, email: true, emailAddress: ' a@b.in ' }),
    { whatsappOptIn: true, emailUpdatesOptIn: true, updatesEmail: 'a@b.in' });
  assert.deepEqual(updatesOrderFields({ whatsapp: false, email: true, emailAddress: 'a@b.in' }).whatsappOptIn, false);
  assert.deepEqual(updatesOrderFields({ whatsapp: true, email: false, emailAddress: 'a@b.in' }),
    { whatsappOptIn: true, emailUpdatesOptIn: false });
});

test('saved address fills the form; default wins; duplicates detected', () => {
  const a = addressFromSaved({ fullName: 'Asha', phone: '9876543210', addressLine1: 'MG Road', city: 'Kochi', state: 'Kerala', postalCode: '682001' });
  assert.equal(a.houseNumber, '');
  assert.equal(a.landmark, '');
  assert.equal(pickStartAddress([{ id: 1 }, { id: 2, isDefault: true }]).id, 2);
  assert.equal(pickStartAddress([{ id: 1 }]).id, 1);
  assert.equal(pickStartAddress([]), null);
  assert.equal(sameAddress(a, { ...a, city: ' kochi ', fullName: 'Other' }), true);
  assert.equal(sameAddress(a, { ...a, postalCode: '682002' }), false);
});

test('payment links: web stays, UPI apps open, Android intent becomes the app scheme', () => {
  assert.deepEqual(paymentLinkAction('https://api.razorpay.com/x'), { kind: 'stay' });
  assert.deepEqual(paymentLinkAction('about:blank'), { kind: 'stay' });
  assert.deepEqual(paymentLinkAction('upi://pay?pa=x@y&am=10'), { kind: 'open', url: 'upi://pay?pa=x@y&am=10' });
  assert.deepEqual(paymentLinkAction('phonepe://pay?pa=x'), { kind: 'open', url: 'phonepe://pay?pa=x' });
  assert.deepEqual(
    paymentLinkAction('intent://pay?pa=x@y&am=10#Intent;scheme=upi;package=com.google.android.apps.nbu.paisa.user;end'),
    { kind: 'open', url: 'upi://pay?pa=x@y&am=10' },
  );
});
