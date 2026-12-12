/**
 * Regression: product descriptions glued headings onto sentences
 * ("Nitro Gas TechnologyGas-charged shocks"). Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aboutBlocks, htmlToText } from '../htmlText.ts';

test('headings and paragraphs stay apart', () => {
  const html = '<h3>Nitro Gas Technology</h3><p>Gas-charged shocks reduce fade.</p><h3>Smoother Ride</h3><p>Better control.</p>';
  assert.equal(htmlToText(html), 'Nitro Gas Technology\n\nGas-charged shocks reduce fade.\n\nSmoother Ride\n\nBetter control.');
});

test('lists become bullets, <br> becomes a line break', () => {
  assert.equal(htmlToText('<ul><li>One</li><li>Two</li></ul>'), '• One\n• Two');
  assert.equal(htmlToText('Line one<br/>Line two'), 'Line one\nLine two');
});

test('entities are decoded, scripts dropped, spaces tidied', () => {
  assert.equal(htmlToText('Tom &amp; Jerry&rsquo;s &#8377;500 &nbsp; deal'), 'Tom & Jerry’s ₹500 deal');
  assert.equal(htmlToText('<p>Hi</p><script>alert(1)</script>'), 'Hi');
  assert.equal(htmlToText('&bogus; &#xZZ;'), '&bogus; &#xZZ;');
});

test('plain text and empty input pass through', () => {
  assert.equal(htmlToText('Just text.'), 'Just text.');
  assert.equal(htmlToText(''), '');
  assert.equal(htmlToText(null), '');
  assert.equal(htmlToText(undefined), '');
});

test('aboutBlocks: short unpunctuated lines become headings, sentences stay paragraphs', () => {
  const b = aboutBlocks('Heavy-Duty Tubular Construction\nStrong tubular metal is built for durability.\n• Fits Bolero\nMade for the Bolero');
  assert.deepEqual(b.map((x) => x.kind), ['heading', 'para', 'bullet', 'para']);
  assert.equal(b[2].text, 'Fits Bolero');
});

test('aboutBlocks: empty text gives no blocks', () => {
  assert.deepEqual(aboutBlocks(''), []);
});
