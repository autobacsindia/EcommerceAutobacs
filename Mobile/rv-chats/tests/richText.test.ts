import { insertLink, parseMessage, plainText, toggleLines, wrapSelection, type Block, type Inline } from '../src/lib/richText';
import { previewLine } from '../src/lib/format';
import { chan } from './fixtures';

const para = (b: Block) => (b.t === 'para' ? b.children : []);
const first = (text: string, names: string[] = []): Inline[] => para(parseMessage(text, names)[0]);

test('old plain messages are one plain paragraph, unchanged', () => {
  expect(parseMessage('Order 1234 shipped < 5pm')).toEqual([{ t: 'para', children: [{ t: 'text', v: 'Order 1234 shipped < 5pm' }] }]);
});

test('bold, italic, underline, strike, code — and nesting', () => {
  expect(first('*a* _b_ __c__ ~d~ `e`').map((n) => n.t)).toEqual(['bold', 'text', 'italic', 'text', 'underline', 'text', 'strike', 'text', 'code']);
  const [bold] = first('*very _important_*');
  expect(bold).toMatchObject({ t: 'bold', children: [{ t: 'text', v: 'very ' }, { t: 'italic' }] });
});

test('leaves snake_case, maths and lone stars alone', () => {
  for (const t of ['order_items_v2', '2*3*4', 'rated 5* service', '__init__twice']) {
    expect(first(t)).toEqual([{ t: 'text', v: t }]);
  }
});

test('colours and highlights from the palette only', () => {
  expect(first('{c:red}late{/c}')).toEqual([{ t: 'colour', colour: 'red', children: [{ t: 'text', v: 'late' }] }]);
  expect(first('{h:yellow}*x*{/h}')[0]).toMatchObject({ t: 'highlight', colour: 'yellow', children: [{ t: 'bold' }] });
  expect(first('{c:#f00}no{/c}')).toEqual([{ t: 'text', v: '{c:#f00}no{/c}' }]);
});

test('links: named web/mail links and bare links; never javascript:', () => {
  expect(first('see [inv](https://x.y/7).')[1]).toMatchObject({ t: 'link', url: 'https://x.y/7', children: [{ t: 'text', v: 'inv' }] });
  expect(first('go https://x.y/a, now')[1]).toMatchObject({ t: 'link', url: 'https://x.y/a' });
  expect(first('[x](javascript:alert(1))').some((n) => n.t === 'link')).toBe(false);
});

test('mentions of known names and @all', () => {
  expect(first('hi @Priya Nair and @all!', ['Priya Nair', 'all']).filter((n) => n.t === 'mention').map((n) => (n as { v: string }).v))
    .toEqual(['@Priya Nair', '@all']);
});

test('lists, quotes and code blocks', () => {
  const blocks = parseMessage('Today:\n- pack\n- ship\n1. call\n2. bill\n> she said ok\n```\n*not bold*\n```');
  expect(blocks.map((b) => b.t)).toEqual(['para', 'list', 'list', 'quote', 'codeblock']);
  expect(blocks[1]).toMatchObject({ t: 'list', ordered: false, items: [[{ v: 'pack' }], [{ v: 'ship' }]] });
  expect(blocks[2]).toMatchObject({ ordered: true });
  expect(blocks[4]).toEqual({ t: 'codeblock', v: '*not bold*' });
});

test('numbered headings keep the numbers they were typed with', () => {
  const blocks = parseMessage('5. FIRST\nOwner: GTM\n6. SECOND\n12) TWELFTH');
  expect(blocks.filter((b) => b.t === 'list').map((b) => (b as { numbers?: number[] }).numbers)).toEqual([[5], [6, 12]]);
});

test('plain text for previews drops markers', () => {
  expect(plainText('{c:red}*Late*{/c} [inv](https://x.y) > q')).toBe('Late inv > q');
  expect(previewLine(chan({ lastPreview: { by: 'Priya Nair', mine: true, text: '*Ship* _now_', deleted: false } }))).toBe('You: Ship now');
});

test('editor buttons: wrap the selection, or put the caret between empty markers', () => {
  expect(wrapSelection('ship now', 5, 8, '*')).toEqual({ text: 'ship *now*', selection: { start: 6, end: 9 } });
  expect(wrapSelection('', 0, 0, '__')).toEqual({ text: '____', selection: { start: 2, end: 2 } });
});

test('editor buttons: lists on the selected lines, and off again', () => {
  expect(toggleLines('pack\nship', 0, 9, 'bullets').text).toBe('- pack\n- ship');
  expect(toggleLines('- pack\n- ship', 0, 13, 'bullets').text).toBe('pack\nship');
  expect(toggleLines('- pack\n- ship', 0, 13, 'numbers').text).toBe('1. pack\n2. ship');
});

test('"@all" is marked only when the message really addressed everyone; no names at all is fine', () => {
  expect(first('hi @all', ['Priya Nair'])).toEqual([{ t: 'text', v: 'hi @all' }]);
  expect(first('hi @ all')).toEqual([{ t: 'text', v: 'hi @ all' }]);
});

test('quote button: starts each line with "> ", replaces a list mark, and takes it off again', () => {
  expect(toggleLines('one\n- two', 0, 9, 'quote').text).toBe('> one\n> two');
  expect(toggleLines('> one\n> two', 0, 11, 'quote').text).toBe('one\ntwo');
  expect(parseMessage(toggleLines('one', 0, 0, 'quote').text)[0].t).toBe('quote');
});

test('link button: words, an address, or nothing chosen, as on the website', () => {
  const sel = (r: ReturnType<typeof insertLink>) => r.text.slice(r.selection.start, r.selection.end);
  const words = insertLink('see price list now', 4, 14);
  expect(words.text).toBe('see [price list](https://) now');
  expect(sel(words)).toBe('https://');
  const address = insertLink('https://a.in', 0, 12);
  expect(address.text).toBe('[https://a.in](https://a.in)');
  expect(sel(address)).toBe('https://a.in');
  expect(sel(insertLink('', 0, 0))).toBe('link text');
});
