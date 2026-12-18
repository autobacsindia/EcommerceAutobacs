/// <reference types="node" />
// Run: npm test. Edit product screen gate (src/features/editGate.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editGate } from '../src/features/editGate.ts';

test('waits for the fresh server copy, then shows the editor', () => {
  assert.equal(editGate({ hasData: true, isError: false, isFetchedAfterMount: false }, false), 'loading', 'cached copy alone may be stale');
  assert.equal(editGate({ hasData: true, isError: false, isFetchedAfterMount: true }, false), 'editor');
  assert.equal(editGate({ hasData: false, isError: true, isFetchedAfterMount: true }, false), 'error');
});

// Regression (bugs 2 and 8): a refetch or the save's own cache write unmounted the editor.
test('once open, the editor stays through refetches and errors', () => {
  assert.equal(editGate({ hasData: true, isError: false, isFetchedAfterMount: true }, true), 'editor');
  assert.equal(editGate({ hasData: true, isError: true, isFetchedAfterMount: true }, true), 'editor');
  assert.equal(editGate({ hasData: false, isError: false, isFetchedAfterMount: false }, true), 'editor');
});
