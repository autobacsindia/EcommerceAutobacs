/// <reference types="node" />
// Run: npm test. Faults found by the daily phone check on 1 January 2027.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { closedText } from '../src/lib/enquiryReply.ts';

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
/** The line that draws the small button with this label. */
const button = (file: string, label: string) => {
  const line = read(file).split('\n').find((l) => l.includes('<Button small') && l.includes(`label="${label}"`));
  assert.ok(line, `${label} is in ${file}`);
  return line;
};

test('a closed enquiry thanks only a supplier who replied', () => {
  assert.match(closedText({ repliedAt: '2027-01-01T10:00:00.000Z' }), /Thank you for your reply/);
  assert.doesNotMatch(closedText({ repliedAt: null }), /Thank you/);
});

// Equal shares (flex: 1) cut the longest label: "Recei…", "Open spreadshe…".
test('side-by-side buttons are sized from their labels, and wrap', () => {
  const rows: [string, string[]][] = [
    ['src/features/StockCard.tsx', ['Received', 'Sold', 'Count', 'Move']],
    ['app/statement.tsx', ['Share PDF link', 'Open spreadsheet']],
  ];
  for (const [file, labels] of rows) {
    for (const label of labels) {
      assert.match(button(file, label), /flexGrow: 1/);
      assert.doesNotMatch(button(file, label), /flex: 1/);
    }
    assert.match(read(file), /flexWrap: 'wrap'/);
  }
});

// The page shown when the account cannot load returns before the main StatusBar.
test('the "Could not load" page sets the clock colour', () => {
  const src = read('app/_layout.tsx');
  const page = src.slice(src.indexOf("phase === 'signedIn' && !account"), src.indexOf('<ErrorState message={errorMessage(accountError)}'));
  assert.match(page, /<StatusBar style=/);
});
