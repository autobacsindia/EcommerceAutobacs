import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import ContactFab from './ContactFab';
import { capture } from '@/lib/analytics';
import { pushToGtm } from '@/lib/gtm';
import { OPEN_HELP_BOT_EVENT } from '@/components/help/helpBotVisibility';
import {
  resetFloatingClearance,
  setBuyBarHeight,
  setBuyButtonsInView,
} from '@/lib/floatingClearance';

let pathname = '/';
jest.mock('next/navigation', () => ({ usePathname: () => pathname }));
jest.mock('@/lib/analytics', () => ({ capture: jest.fn() }));
jest.mock('@/lib/gtm', () => ({ pushToGtm: jest.fn() }));

beforeEach(() => {
  jest.clearAllMocks();
  act(() => resetFloatingClearance());
});

const stack = () => screen.getByTestId('contact-fab');

describe('ContactFab', () => {
  it('links WhatsApp and Call to the support number', () => {
    pathname = '/';
    render(<ContactFab />);
    expect(screen.getByLabelText(/whatsapp/i)).toHaveAttribute('href', expect.stringContaining('https://wa.me/919895257905'));
    expect(screen.getByLabelText(/call us/i)).toHaveAttribute('href', 'tel:+919895257905');
  });

  it.each(['/admin/orders', '/team', '/team/members', '/cart', '/checkout', '/checkout/success', '/staff-invite'])(
    'stays out of %s',
    (path) => {
      pathname = path;
      const { container } = render(<ContactFab />);
      expect(container).toBeEmptyDOMElement();
    },
  );

  it('does not hide on a page that merely starts with "team"', () => {
    pathname = '/teamwork-guide';
    render(<ContactFab />);
    expect(screen.getByLabelText(/whatsapp/i)).toBeInTheDocument();
  });

  it('includes the product link in the WhatsApp message on a product page', () => {
    pathname = '/products/ironman-reco-traks';
    render(<ContactFab />);
    const href = decodeURIComponent(screen.getByLabelText(/whatsapp/i).getAttribute('href') || '');
    expect(href).toContain('/products/ironman-reco-traks');
  });

  it('treats product search as a normal page, not a product page', () => {
    pathname = '/products/search';
    render(<ContactFab />);
    const href = decodeURIComponent(screen.getByLabelText(/whatsapp/i).getAttribute('href') || '');
    expect(href).not.toContain('/products/search');
  });

  describe('on phones: three separate buttons, one tap each', () => {
    it('shows WhatsApp, Call and Chat as their own 44px buttons, with no menu toggle', () => {
      pathname = '/';
      render(<ContactFab />);
      const buttons = [
        screen.getByLabelText(/whatsapp/i),
        screen.getByLabelText(/call us/i),
        screen.getByRole('button', { name: 'Chat with us' }),
      ];
      for (const el of buttons) {
        expect(el).not.toHaveClass('hidden');
        expect(el).toHaveClass('flex', 'h-11', 'w-11'); // 44px tap target
      }
      // Stacked top-to-bottom in this order at the bottom-right (the desktop-
      // only Need help button above them is hidden on phones).
      expect([...stack().children].filter((el) => !el.classList.contains('max-md:hidden'))).toEqual(buttons);
      expect(stack()).toHaveClass('fixed', 'flex-col');
      expect(screen.queryByRole('button', { name: /contact us/i })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { expanded: false })).not.toBeInTheDocument();
    });

    it('keeps desktop as before: 56px WhatsApp + Call, chat via HelpBot\'s own launcher', () => {
      pathname = '/';
      render(<ContactFab />);
      expect(screen.getByLabelText(/whatsapp/i)).toHaveClass('md:h-14', 'md:w-14');
      expect(screen.getByLabelText(/call us/i)).toHaveClass('md:h-14', 'md:w-14');
      expect(screen.getByRole('button', { name: 'Chat with us' })).toHaveClass('md:hidden');
      expect(stack()).toHaveClass('md:bottom-28');
    });

    it('Chat opens the help chat and counts one chat contact', () => {
      pathname = '/orders';
      const opened = jest.fn();
      window.addEventListener(OPEN_HELP_BOT_EVENT, opened);
      render(<ContactFab />);
      fireEvent.click(screen.getByRole('button', { name: 'Chat with us' }));
      window.removeEventListener(OPEN_HELP_BOT_EVENT, opened);
      expect(opened).toHaveBeenCalledTimes(1);
      expect(capture).toHaveBeenCalledTimes(1);
      expect(capture).toHaveBeenCalledWith('contact_click', { channel: 'chat', path: '/orders' });
    });

    it('leaves Chat out where the help chat is not available', () => {
      pathname = '/login';
      render(<ContactFab />);
      expect(screen.queryByRole('button', { name: 'Chat with us' })).not.toBeInTheDocument();
      expect(screen.getByLabelText(/whatsapp/i)).toBeInTheDocument();
    });
  });

  describe('never covers the buy buttons', () => {
    it('sits 16px off the bottom with no buy bar, and keeps desktop at bottom-28', () => {
      pathname = '/products/ironman-reco-traks';
      render(<ContactFab />);
      expect(stack().style.transform).toBe('translateY(-0px)');
      expect(stack().className).toContain('bottom-[calc(16px_+_env(safe-area-inset-bottom))]');
      expect(stack()).toHaveClass('md:bottom-28');
    });

    it('lifts above the sticky buy bar by its measured height, and drops back when it hides', () => {
      pathname = '/products/ironman-reco-traks';
      render(<ContactFab />);
      act(() => setBuyBarHeight(117)); // the taller sale variant
      // A transform, not `bottom`, so the lift is not a layout shift (CLS).
      expect(stack().style.transform).toBe('translateY(-117px)');
      act(() => setBuyBarHeight(0));
      expect(stack().style.transform).toBe('translateY(-0px)');
    });

    it('steps aside on phones while Add to cart / Buy now are on screen', () => {
      pathname = '/products/ironman-reco-traks';
      render(<ContactFab />);
      const token = {};
      act(() => setBuyButtonsInView(token, true));
      expect(stack()).toHaveClass('max-md:invisible', 'max-md:opacity-0', 'max-md:pointer-events-none');
      act(() => setBuyButtonsInView(token, false));
      expect(stack()).not.toHaveClass('max-md:invisible');
    });
  });

  it('reserves room after the page on phones so content can scroll clear of the stack', () => {
    pathname = '/orders';
    render(<ContactFab />);
    const spacer = screen.getByTestId('fab-clearance');
    expect(spacer).toHaveClass('md:hidden');
    expect(spacer.className).toContain('h-[calc(172px'); // 16 + 3×44 + 2×8, plus air
  });

  it('records each channel tap once, in PostHog and GTM', () => {
    pathname = '/orders';
    render(<ContactFab />);
    fireEvent.click(screen.getByLabelText(/whatsapp/i));
    fireEvent.click(screen.getByLabelText(/call us/i));
    expect(capture).toHaveBeenCalledTimes(2);
    expect(capture).toHaveBeenNthCalledWith(1, 'contact_click', { channel: 'whatsapp', path: '/orders' });
    expect(capture).toHaveBeenNthCalledWith(2, 'contact_click', { channel: 'call', path: '/orders' });
    expect(pushToGtm).toHaveBeenCalledTimes(2);
    expect(pushToGtm).toHaveBeenNthCalledWith(1, { event: 'contact_click', contact_channel: 'whatsapp', page_path: '/orders' });
    expect(pushToGtm).toHaveBeenNthCalledWith(2, { event: 'contact_click', contact_channel: 'call', page_path: '/orders' });
  });
});

/**
 * "Need help?" was a tab pinned to the right edge (HelpWidget). Product rows and
 * carousels run to that edge at every width, so it sat on a product card at
 * 768/1024px and on the carousel arrows at 1280/1440px. It now lives in this
 * stack, on tablet/desktop only.
 */
describe('ContactFab — Need help button', () => {
  const needHelp = () => screen.queryByRole('link', { name: /need help/i });

  it('is the top button of the stack and opens /contact', () => {
    pathname = '/';
    render(<ContactFab />);
    expect(needHelp()).toHaveAttribute('href', '/contact');
    expect(stack().firstElementChild).toBe(needHelp());
  });

  it('is tablet/desktop only — phones keep the WhatsApp / Call / Chat trio', () => {
    pathname = '/';
    render(<ContactFab />);
    expect(needHelp()).toHaveClass('max-md:hidden');
  });

  it('a click counts one Need-help contact', () => {
    pathname = '/products/some-part';
    render(<ContactFab />);
    fireEvent.click(needHelp()!);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledWith('contact_click', { channel: 'need_help', path: '/products/some-part' });
  });

  it.each(['/contact', '/login', '/register'])('is left out on %s', (path) => {
    pathname = path;
    render(<ContactFab />);
    expect(needHelp()).toBeNull();
    expect(screen.getByLabelText(/whatsapp/i)).toBeInTheDocument();
  });

  it('is no longer a fixed tab of its own (nothing pinned to the right edge)', () => {
    const fs = jest.requireActual<typeof import('fs')>('fs');
    const path = jest.requireActual<typeof import('path')>('path');
    expect(fs.existsSync(path.join(__dirname, 'HelpWidget.tsx'))).toBe(false);
  });
});
