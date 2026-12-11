/**
 * "Need help?" tab on the right edge (owner, 2026-12-10: back where it was, not a
 * round icon in the WhatsApp/Call stack). It must never cover the sticky header
 * or the bottom-right buttons, a tap opens /contact, and a drag is not a contact.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import HelpWidget from './HelpWidget';
import { trackContact } from '@/lib/contactTracking';

const push = jest.fn();
let pathname = '/products';
jest.mock('next/navigation', () => ({ useRouter: () => ({ push }), usePathname: () => pathname }));
jest.mock('@/lib/contactTracking', () => ({ trackContact: jest.fn() }));

const setViewport = (w: number, h = 900) => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: w });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: h });
};
const tab = () => screen.getByRole('button', { name: /Need help/ });
const topOf = () => parseFloat(tab().style.top);

beforeAll(() => {
  // jsdom has no pointer capture; the tab calls it on drag.
  HTMLElement.prototype.setPointerCapture = () => {};
  HTMLElement.prototype.releasePointerCapture = () => {};
});

beforeEach(() => {
  pathname = '/products';
  push.mockReset();
  (trackContact as jest.Mock).mockClear();
  localStorage.removeItem('help-widget-top-ratio');
  setViewport(1440, 900);
});

describe('Need-help tab', () => {
  it('sits on the right edge, tablet/desktop only', () => {
    render(<HelpWidget />);
    expect(tab()).toHaveClass('fixed', 'right-0', 'hidden', 'md:flex');
    expect(screen.getByText('Need help?')).toBeInTheDocument();
  });

  it('a tap counts one Need-help contact and opens /contact', () => {
    render(<HelpWidget />);
    const y = topOf() + 10;
    act(() => {
      fireEvent.pointerDown(tab(), { clientY: y, pointerId: 1 });
      fireEvent.pointerUp(tab(), { clientY: y, pointerId: 1 });
    });
    expect(trackContact).toHaveBeenCalledTimes(1);
    expect(trackContact).toHaveBeenCalledWith('need_help', '/products');
    expect(push).toHaveBeenCalledWith('/contact');
  });

  it('dragging it out of the way is not a contact', () => {
    render(<HelpWidget />);
    const y = topOf() + 10;
    act(() => {
      fireEvent.pointerDown(tab(), { clientY: y, pointerId: 1 });
      fireEvent.pointerMove(tab(), { clientY: y - 80, pointerId: 1 });
      fireEvent.pointerUp(tab(), { clientY: y - 80, pointerId: 1 });
    });
    expect(trackContact).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it('never goes above the sticky header on desktop', () => {
    localStorage.setItem('help-widget-top-ratio', '0');
    render(<HelpWidget />);
    expect(topOf()).toBeGreaterThanOrEqual(134);
  });

  it('a saved position at the very bottom is lifted above the WhatsApp/Call buttons', () => {
    localStorage.setItem('help-widget-top-ratio', '1');
    render(<HelpWidget />);
    expect(topOf() + tab().offsetHeight).toBeLessThanOrEqual(900 - 252);
  });

  it.each(['/contact', '/login', '/register', '/cart', '/checkout', '/admin/orders'])('is left out on %s', (path) => {
    pathname = path;
    render(<HelpWidget />);
    expect(screen.queryByRole('button', { name: /Need help/ })).toBeNull();
  });
});
