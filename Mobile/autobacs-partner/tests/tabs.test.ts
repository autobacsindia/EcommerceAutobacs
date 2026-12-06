/// <reference types="node" />
// Run: npm test.
import { test } from 'node:test';
import assert from 'node:assert/strict';

// Regression: Profile (with Sign out) was unreachable — `href: null` makes
// expo-router 58 redirect away from the screen instead of only hiding its button.
test('a button-less tab keeps its route', async () => {
  const { HIDDEN_TAB_BUTTON } = await import('../src/features/tabs.ts');
  assert.equal('href' in HIDDEN_TAB_BUTTON, false);
  assert.equal(HIDDEN_TAB_BUTTON.tabBarButton(), null);
  assert.equal(HIDDEN_TAB_BUTTON.tabBarItemStyle.display, 'none');
});
