/**
 * Saved-address rules (My addresses screen). Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addressProblem, normaliseMobile, toSavedAddress } from '../addressRules.ts';

const good = {
  fullName: 'Asha Menon', phone: '+91 98765 43210', houseNumber: 'Rose Villa', addressLine1: 'MG Road, Edappally',
  landmark: 'Opp. Lulu Mall', city: 'Kochi', state: 'Kerala', postalCode: '682024',
};

test('normaliseMobile accepts +91 / leading 0 and rejects junk', () => {
  assert.equal(normaliseMobile('+91 98765 43210'), '9876543210');
  assert.equal(normaliseMobile('09876543210'), '9876543210');
  assert.equal(normaliseMobile('12345'), null);
  assert.equal(normaliseMobile('5876543210'), null);
});

test('a complete address passes', () => {
  assert.equal(addressProblem(good), null);
});

test('each required field is checked', () => {
  assert.match(addressProblem({ ...good, fullName: ' ' }), /name/i);
  assert.match(addressProblem({ ...good, phone: '123' }), /mobile/i);
  assert.ok(addressProblem({ ...good, houseNumber: '' }));
  assert.ok(addressProblem({ ...good, addressLine1: 'road' }));
  assert.match(addressProblem({ ...good, landmark: ' ' }), /landmark/i); // compulsory since the pilot-order review
  assert.match(addressProblem({ ...good, houseNumber: 'WMG8+2R8' }), /map code/i);
  assert.match(addressProblem({ ...good, city: '' }), /city/i);
  assert.match(addressProblem({ ...good, state: '' }), /state/i);
  assert.match(addressProblem({ ...good, postalCode: '6820' }), /PIN/);
});

test('toSavedAddress keeps only server fields and drops empties', () => {
  const a = toSavedAddress({ ...good, landmark: '', _id: 'x', country: 'India', role: 'admin', isDefault: true });
  assert.equal('_id' in a, false);
  assert.equal('role' in a, false);
  assert.equal(a.landmark, undefined);
  assert.equal(a.isDefault, true);
  assert.equal(toSavedAddress({ ...good, isDefault: 'yes' }).isDefault, false);
});
