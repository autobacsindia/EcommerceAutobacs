/**
 * The fuller formatting set: underline, quote, named links, text colour and
 * highlight, numbered lists and code blocks from the toolbar, keyboard
 * shortcuts, and the live preview. Everything is drawn as React elements from
 * plain characters — never HTML — so these also pin what must NOT happen:
 * a javascript: link, an unknown colour, HTML typed into a message.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { formatMessage, hasFormatting, plainLine } from './chatFormat';
import Composer, { insertLink, prefixLines, wrapWith } from './Composer';
import type { ChatPerson } from '@/hooks/queries/useTeamChat';

jest.mock('@/hooks/queries/useTeamChat', () => ({ useRecentOrders: () => ({ data: [], isLoading: false }) }));

const show = (text: string) => render(<div data-testid="m">{formatMessage(text)}</div>);
const box = () => screen.getByTestId('m');

describe('drawing the new markers', () => {
  it('underline, and "__" is not an empty italic', () => {
    show('__Urgent__ and _calm_');
    expect(box().querySelector('u')).toHaveTextContent('Urgent');
    expect(box().querySelectorAll('em')).toHaveLength(1);
  });

  it('leaves __init__-style words alone', () => {
    show('call __init__twice');
    expect(box().querySelector('u')).toBeNull();
  });

  it('quotes: "> " lines become one quote block, with formatting inside', () => {
    show('> the customer said\n> *yes*\nso we ship');
    const q = box().querySelector('blockquote')!;
    expect(q).toHaveTextContent('the customer said yes');
    expect(q.querySelector('strong')).toHaveTextContent('yes');
    expect(box()).toHaveTextContent('so we ship');
  });

  it('"a > b" mid-line is not a quote', () => {
    show('price > 500');
    expect(box().querySelector('blockquote')).toBeNull();
  });

  it('named links open the address in a new tab, with their own words', () => {
    show('see [the invoice](https://example.com/inv/7) now');
    const a = screen.getByRole('link', { name: 'the invoice' });
    expect(a).toHaveAttribute('href', 'https://example.com/inv/7');
    expect(a).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('never makes a link out of javascript: or data: addresses', () => {
    show('[click](javascript:alert(1)) [x](data:text/html,hi)');
    expect(screen.queryByRole('link')).toBeNull();
    expect(box()).toHaveTextContent('[click](javascript:alert(1))');
  });

  it('text colour and highlight from the fixed palette', () => {
    show('{c:red}overdue{/c} and {h:yellow}*check*{/h}');
    expect(screen.getByText('overdue')).toHaveClass('text-red-600');
    const mark = box().querySelector('mark')!;
    expect(mark).toHaveClass('bg-yellow-200');
    expect(mark.querySelector('strong')).toHaveTextContent('check');
  });

  it('a colour outside the palette is left as typed (no style injection)', () => {
    show('{c:#ff0000;background:url(x)}hi{/c}');
    expect(box()).toHaveTextContent('{c:#ff0000;background:url(x)}hi{/c}');
    expect(box().querySelector('[class*="text-"]')).toBeNull();
  });

  it('HTML typed into a message is shown as characters, never run', () => {
    show('<img src=x onerror=alert(1)> {c:red}<b>x</b>{/c}');
    expect(box().querySelector('img, b')).toBeNull();
    expect(box()).toHaveTextContent('<img src=x onerror=alert(1)>');
  });

  it('plain previews drop every marker', () => {
    expect(plainLine('{c:red}late{/c} [inv](https://x.y) __u__ > q')).toBe('late inv u > q');
    expect(plainLine('> quoted line')).toBe('quoted line');
  });

  it('knows when there is formatting worth previewing', () => {
    expect(hasFormatting('just words')).toBe(false);
    expect(hasFormatting('a https://x.y link')).toBe(false);
    expect(hasFormatting('{h:green}ok{/h}')).toBe(true);
    expect(hasFormatting('1. first')).toBe(true);
  });

  it('old plain messages still show exactly as before', () => {
    show('Order 1234 shipped. Call 98765 43210 if any issue');
    expect(box().textContent).toBe('Order 1234 shipped. Call 98765 43210 if any issue');
  });
});

describe('toolbar helpers', () => {
  it('wraps with different opening and closing markers, caret inside when empty', () => {
    expect(wrapWith('make red', 5, 8, '{c:red}', '{/c}')).toEqual({ text: 'make {c:red}red{/c}', start: 12, end: 15 });
    expect(wrapWith('', 0, 0, '{h:yellow}', '{/h}')).toEqual({ text: '{h:yellow}{/h}', start: 10, end: 10 });
  });

  it('numbers, bullets and quotes the selected lines, and toggles them off', () => {
    expect(prefixLines('one\ntwo', 0, 7, 'number').text).toBe('1. one\n2. two');
    expect(prefixLines('1. one\n2. two', 0, 13, 'number').text).toBe('one\ntwo');
    expect(prefixLines('- a\n- b', 0, 7, 'number').text).toBe('1. a\n2. b'); // switches list type
    expect(prefixLines('hello', 2, 2, 'quote').text).toBe('> hello');
  });

  it('link: selected words get an address to fill in; a selected address links itself', () => {
    const words = insertLink('see invoice', 4, 11);
    expect(words.text).toBe('see [invoice](https://)');
    expect(words.text.slice(words.start, words.end)).toBe('https://');
    const url = insertLink('https://x.y/z', 0, 13);
    expect(url.text).toBe('[https://x.y/z](https://x.y/z)');
    const none = insertLink('', 0, 0);
    expect(none.text.slice(none.start, none.end)).toBe('link text');
  });
});

describe('in the message box', () => {
  const people: ChatPerson[] = [];
  beforeEach(() => {
    localStorage.clear();
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 0; });
  });
  afterEach(() => jest.restoreAllMocks());

  const setup = () => {
    const onSend = jest.fn();
    render(<Composer channelName="#company" people={people} teams={[]} onSend={onSend} />);
    const el = screen.getByRole('textbox', { name: 'Message #company' }) as HTMLTextAreaElement;
    const select = (value: string, a: number, b: number) => {
      fireEvent.change(el, { target: { value } });
      el.setSelectionRange(a, b);
    };
    return { onSend, el, select };
  };

  it('the Aa button opens the formatting bar with every tool, and it is remembered', () => {
    setup();
    fireEvent.click(screen.getByRole('button', { name: 'Formatting' }));
    const bar = screen.getByRole('toolbar', { name: 'Formatting' });
    for (const name of [/Bold/, /Italic/, /Underline/, /Strikethrough/, /Link/, /Bulleted list/, /Numbered list/, /Quote/, /^Code \(/, /Code block/, /Text colour/]) {
      expect(screen.getAllByRole('button', { name }).some((b) => bar.contains(b))).toBe(true);
    }
    expect(localStorage.getItem('roavion-chat-format-bar')).toBe('1');
  });

  it.each([
    [{ key: 'u', ctrlKey: true }, '__late__'],
    [{ key: 'X', code: 'KeyX', ctrlKey: true, shiftKey: true }, '~late~'],
    [{ key: 'e', ctrlKey: true }, '`late`'],
    [{ key: '*', code: 'Digit8', ctrlKey: true, shiftKey: true }, '- late'],
    [{ key: '&', code: 'Digit7', ctrlKey: true, shiftKey: true }, '1. late'],
    [{ key: '(', code: 'Digit9', ctrlKey: true, shiftKey: true }, '> late'],
    [{ key: 'b', metaKey: true }, '*late*'],
  ])('shortcut %o formats the selection', (keys, expected) => {
    const { el, select } = setup();
    select('late', 0, 4);
    fireEvent.keyDown(el, keys);
    expect(el.value).toBe(expected);
  });

  it('colour: pick red for the selected words', () => {
    const { el, select } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Formatting' }));
    select('pay today', 4, 9);
    fireEvent.click(screen.getByRole('button', { name: 'Text colour and highlight' }));
    fireEvent.click(screen.getByRole('button', { name: 'red text' }));
    expect(el.value).toBe('pay {c:red}today{/c}');
  });

  it('shows a live preview of the formatted message, and sends the markers', () => {
    const { el, onSend } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Formatting' }));
    fireEvent.change(el, { target: { value: '*Ship* {c:green}today{/c}' } });
    const preview = screen.getByRole('region', { name: 'Preview' });
    expect(preview.querySelector('strong')).toHaveTextContent('Ship');
    expect(screen.getAllByText('today').some((n) => n.classList.contains('text-green-700'))).toBe(true);
    fireEvent.keyDown(el, { key: 'Enter' });
    expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ text: '*Ship* {c:green}today{/c}' }));
  });
});
