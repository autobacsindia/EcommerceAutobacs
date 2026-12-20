/**
 * Contact, consultation and affiliate-application checks. Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  affiliateBody, affiliateProblems, consultationBody, consultationProblems, contactBody, contactProblems,
  EMPTY_AFFILIATE_FORM, indianMobile, replyProblem, stateNames,
} from '../formRules.ts';
import { GST_STATE_BY_CODE } from '../accountTypeRules.ts';

test('indianMobile accepts +91 / spaces and rejects junk', () => {
  assert.equal(indianMobile('+91 98765 43210'), '9876543210');
  assert.equal(indianMobile('98765-43210'), '9876543210');
  assert.equal(indianMobile('5876543210'), null);
  assert.equal(indianMobile('12345'), null);
});

test('contact form: signed in needs only a message; signed out also name + email', () => {
  assert.deepEqual(contactProblems({ subject: '', message: 'Hello' }, true), {});
  assert.ok(contactProblems({ subject: '', message: '  ' }, true).message);
  const guest = contactProblems({ subject: '', message: 'Hi', name: '', email: 'nope' }, false);
  assert.ok(guest.name && guest.email);
  assert.deepEqual(contactProblems({ subject: '', message: 'Hi', name: 'Asha', email: 'asha@example.com' }, false), {});
});

test('contact body leaves empty fields out (the server fills the subject)', () => {
  assert.deepEqual(contactBody({ subject: ' ', message: ' Hi ' }), { message: 'Hi' });
  assert.deepEqual(contactBody({ subject: 'Order', message: 'Hi', name: 'A', email: 'a@b.co' }, 'o1'), {
    message: 'Hi', subject: 'Order', name: 'A', email: 'a@b.co', orderId: 'o1',
  });
});

test('reply must not be empty', () => {
  assert.match(replyProblem('  '), /write your reply/);
  assert.equal(replyProblem('Thanks'), '');
});

const goodConsult = { name: 'Asha', whatsapp: '9876543210', email: 'asha@example.com', city: 'Kochi', makeModel: 'Hyundai Creta', notes: '' };

test('consultation needs the same fields as the website and server', () => {
  assert.deepEqual(consultationProblems(goodConsult), {});
  const p = consultationProblems({ name: 'A', whatsapp: '123', email: 'x', city: '', makeModel: '', notes: '' });
  assert.deepEqual(Object.keys(p).sort(), ['city', 'email', 'makeModel', 'name', 'whatsapp']);
  assert.equal(consultationBody(goodConsult).mode, 'To be discussed');
});

const STATES = stateNames(GST_STATE_BY_CODE);
const goodAffiliate = {
  ...EMPTY_AFFILIATE_FORM,
  name: 'Asha Menon', email: 'asha@example.com', phone: '+91 9876543210', website: 'https://instagram.com/asha',
  panNumber: 'abcde1234f', accountHolderName: 'Asha Menon', accountNumber: '12345678', ifsc: 'hdfc0001234',
  line1: 'MG Road', city: 'Kochi', state: 'Kerala', postalCode: '682024', acceptTerms: true,
};

test('a complete affiliate application passes and is normalised like the server', () => {
  assert.deepEqual(affiliateProblems(goodAffiliate, STATES), {});
  const body = affiliateBody(goodAffiliate);
  assert.equal(body.panNumber, 'ABCDE1234F');
  assert.equal(body.ifsc, 'HDFC0001234');
  assert.equal(body.acceptTerms, true);
  assert.deepEqual(body.address, { line1: 'MG Road', city: 'Kochi', state: 'Kerala', postalCode: '682024' });
  assert.equal('gstin' in body, false);
});

test('affiliate application catches what the server validator refuses', () => {
  const p = affiliateProblems({
    ...goodAffiliate, website: 'instagram.com/asha', panNumber: 'ABC', accountNumber: '12a', ifsc: 'HDFC1234567',
    state: 'Kerela', postalCode: '012345', acceptTerms: false, gstin: 'BAD',
  }, STATES);
  assert.deepEqual(Object.keys(p).sort(), ['acceptTerms', 'accountNumber', 'gstin', 'ifsc', 'panNumber', 'postalCode', 'state', 'website']);
  assert.ok(STATES.includes('Kerala'));
  assert.equal(new Set(STATES).size, STATES.length);
});
