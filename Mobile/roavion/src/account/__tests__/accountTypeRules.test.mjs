/**
 * Business / personal account rules (mirror of the website + server). Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  businessFormErrors, businessFormFrom, gstinCheckDigit, gstinProblem, isBusiness, normalizeGstin, readAccountType, toAccountTypePayload,
} from '../accountTypeRules.ts';

// A structurally valid GSTIN built with the real check digit.
const BASE = '32AAPFU0939F1Z';
const GOOD = BASE + gstinCheckDigit(BASE);

test('a valid GSTIN passes, with spaces/dashes and lower case tolerated', () => {
  assert.equal(gstinProblem(GOOD), '');
  assert.equal(gstinProblem(` ${GOOD.slice(0, 5).toLowerCase()}-${GOOD.slice(5)} `), '');
  assert.equal(normalizeGstin('32 aapfu-0939f1z'), '32AAPFU0939F1Z');
});

test('GSTIN problems use the website/server sentences', () => {
  assert.equal(gstinProblem(''), 'Enter your 15-character GSTIN.');
  assert.match(gstinProblem('32AAPFU0939'), /15 characters; this one is 11/);
  assert.match(gstinProblem('32AAPFU0939F1A1'), /not a valid GSTIN format/);
  assert.match(gstinProblem('00AAPFU0939F1Z' + gstinCheckDigit('00AAPFU0939F1Z')), /"00" is not a GST state code/);
  const wrong = GOOD.slice(0, 14) + (GOOD[14] === 'A' ? 'B' : 'A');
  assert.match(gstinProblem(wrong), /check-digit/);
});

test('business form needs a company name and a valid GSTIN', () => {
  assert.deepEqual(Object.keys(businessFormErrors({ legalName: '', tradeName: '', gstin: '' })).sort(), ['gstin', 'legalName']);
  assert.deepEqual(businessFormErrors({ legalName: 'Roavion Automotive', tradeName: '', gstin: GOOD }), {});
  assert.ok(businessFormErrors({ legalName: 'x'.repeat(201), tradeName: '', gstin: GOOD }).legalName);
});

test('payloads match PUT /profile/account-type', () => {
  assert.deepEqual(toAccountTypePayload('personal'), { accountType: 'personal' });
  assert.deepEqual(toAccountTypePayload('business', { legalName: ' Acme ', tradeName: '', gstin: GOOD.toLowerCase() }), {
    accountType: 'business',
    business: { legalName: 'Acme', gstin: GOOD },
  });
  assert.deepEqual(toAccountTypePayload('business', { legalName: 'Acme', tradeName: ' A1 ', gstin: GOOD }).business.tradeName, 'A1');
});

test('readAccountType: missing fields stay missing (never guessed as personal)', () => {
  assert.deepEqual(readAccountType({}), {});
  assert.deepEqual(readAccountType(null), {});
  const r = readAccountType({ accountType: 'enterprise', accountTypePending: false, business: { legalName: 'Acme', gstin: GOOD, tradeName: null, stateCode: '32' } });
  assert.equal(isBusiness(r.accountType), true);
  assert.deepEqual(r.business, { legalName: 'Acme', tradeName: null, gstin: GOOD, stateCode: '32' });
  assert.deepEqual(readAccountType({ accountType: 'individual', accountTypePending: true, business: null }), {
    accountType: 'individual', accountTypePending: true, business: null,
  });
  assert.deepEqual(businessFormFrom(null), { legalName: '', tradeName: '', gstin: '' });
});
