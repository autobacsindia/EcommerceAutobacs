import assert from 'node:assert/strict';
import { test } from 'node:test';
import { secureToggle } from '../src/features/secureField.ts';

test('an ordinary field gets no eye button', () => {
  assert.equal(secureToggle(undefined, false, 'Email'), null);
  assert.equal(secureToggle(false, true, 'Email'), null);
});

test('a password field starts hidden and offers to show it', () => {
  assert.deepEqual(secureToggle(true, false, 'Password'), {
    masked: true,
    icon: 'eye-outline',
    accessibilityLabel: 'Show password',
  });
});

test('after tapping the eye the text is readable and the button offers to hide it', () => {
  assert.deepEqual(secureToggle(true, true, 'New password'), {
    masked: false,
    icon: 'eye-off-outline',
    accessibilityLabel: 'Hide new password',
  });
});

test('a blank label still gives the button a spoken name', () => {
  assert.equal(secureToggle(true, false, '  ')?.accessibilityLabel, 'Show text');
});
