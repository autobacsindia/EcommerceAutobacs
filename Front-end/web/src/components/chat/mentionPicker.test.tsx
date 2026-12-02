/**
 * The @mention picker. Regression for the owner's report: "I type @Am, it
 * suggests people, but clicking a suggestion doesn't work."
 *
 * Cause: the picker read the text up to the caret but replaced a "@…" at the
 * END of the whole message. Mid-sentence, a click did nothing — or deleted
 * every word after the caret.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import Composer from './Composer';
import { mentionQueryAt, moveActive, replaceMentionAt } from './mentionText';
import type { ChatPerson } from '@/hooks/queries/useTeamChat';

jest.mock('@/hooks/queries/useTeamChat', () => ({ useRecentOrders: () => ({ data: [], isLoading: false }) }));

const person = (id: string, name: string): ChatPerson => ({ id, name, role: 'staff', team: 'sales', teamLabel: 'GTM', isHead: false });
const amit = person('amit', 'Amit Kumar');
const amrita = person('amrita', 'Amrita Shah');
const ravi = person('ravi', 'Ravi Nair');

/** Type `value` with the caret at `caret` (the end by default), as a browser would. */
function typeAt(box: HTMLTextAreaElement, value: string, caret = value.length) {
  box.focus();
  fireEvent.change(box, { target: { value, selectionStart: caret, selectionEnd: caret } });
}

// Frames run after React has drawn the new text, as in a browser.
let frames: FrameRequestCallback[] = [];
const flushFrames = () => act(() => { frames.splice(0).forEach((cb) => cb(0)); });
beforeEach(() => {
  frames = [];
  jest.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { frames.push(cb); return frames.length; });
});
afterEach(() => jest.restoreAllMocks());

function setup() {
  const onSend = jest.fn();
  render(<Composer channelName="#company" people={[amit, amrita, ravi]} teams={[]} onSend={onSend} />);
  return { onSend, box: screen.getByRole('textbox', { name: 'Message #company' }) as HTMLTextAreaElement };
}

describe('mention text helpers', () => {
  it('reads the "@…" that ends at the caret, not at the end of the message', () => {
    expect(mentionQueryAt('please @Am check this.', 'please @Am'.length)).toBe('Am');
    expect(mentionQueryAt('please @Am check this.')).toBeNull();
    expect(mentionQueryAt('email me@home')).toBeNull(); // "@" inside a word is not a mention
  });

  it('replaces only the mention at the caret and keeps the words after it', () => {
    expect(replaceMentionAt('please @Am check this.', 10, 'Amit Kumar'))
      .toEqual({ text: 'please @Amit Kumar check this.', caret: 'please @Amit Kumar '.length });
    expect(replaceMentionAt('please @Amcheck this order', 10, 'Amit Kumar')?.text).toBe('please @Amit Kumar check this order');
    expect(replaceMentionAt('hi @Am', 6, 'Amit Kumar')).toEqual({ text: 'hi @Amit Kumar ', caret: 15 });
    expect(replaceMentionAt('no mention here', 4, 'X')).toBeNull();
  });

  it('wraps the highlighted row at both ends', () => {
    expect(moveActive(0, -1, 3)).toBe(2);
    expect(moveActive(2, 1, 3)).toBe(0);
    expect(moveActive(0, 1, 0)).toBe(0);
  });
});

describe('Composer @mention picker', () => {
  it('clicking a suggestion mid-sentence inserts the name, keeps the rest, and puts the caret after it', () => {
    const { box } = setup();
    typeAt(box, 'please @Am check this.', 'please @Am'.length);
    fireEvent.click(screen.getByRole('option', { name: /Amit Kumar/ }));
    flushFrames();
    expect(box.value).toBe('please @Amit Kumar check this.');
    expect(box.selectionStart).toBe('please @Amit Kumar '.length);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('clicking at the end works and the picked person is sent as a mention (so they are notified)', () => {
    const { box, onSend } = setup();
    typeAt(box, 'Hi @Am');
    fireEvent.click(screen.getByRole('option', { name: /Amrita Shah/ }));
    expect(box.value).toBe('Hi @Amrita Shah ');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ text: 'Hi @Amrita Shah', mentions: ['amrita'] }));
  });

  it('arrow keys move the highlight; Enter picks the highlighted person instead of sending', () => {
    const { box, onSend } = setup();
    typeAt(box, '@Am');
    const options = screen.getAllByRole('option');
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    expect(box).toHaveAttribute('aria-activedescendant', screen.getAllByRole('option')[1].id);
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(box.value).toBe('@Amrita Shah ');
    expect(onSend).not.toHaveBeenCalled();
  });

  it('ArrowUp wraps to the last row, and Tab picks', () => {
    const { box } = setup();
    typeAt(box, '@Am');
    fireEvent.keyDown(box, { key: 'ArrowUp' });
    fireEvent.keyDown(box, { key: 'Tab' });
    expect(box.value).toBe('@Amrita Shah ');
  });

  it('Esc closes the picker and leaves the text alone', () => {
    const { box } = setup();
    typeAt(box, 'hello @Am');
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(box.value).toBe('hello @Am');
  });

  it('names that start with the letters come first', () => {
    const { box } = setup();
    typeAt(box, '@r'); // all three names contain an "r"; only "Ravi Nair" starts with one
    expect(screen.getAllByRole('option')[0]).toHaveTextContent('Ravi Nair');
  });

  it('a tap that blurred the box still inserts at the last caret (phones)', () => {
    const { box } = setup();
    typeAt(box, 'ok @Am then', 'ok @Am'.length);
    act(() => box.blur());
    fireEvent.click(screen.getByRole('option', { name: /Amit Kumar/ }));
    expect(box.value).toBe('ok @Amit Kumar then');
  });
});
