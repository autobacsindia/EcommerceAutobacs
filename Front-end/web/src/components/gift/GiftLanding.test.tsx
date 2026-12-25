import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import GiftLanding from './GiftLanding';
import apiClient from '@/lib/api-client';
import { ApiError } from '@/lib/api-types';
import { useAuth } from '@/context/AuthContext';
import { capture } from '@/lib/analytics';
import { readPendingCoupon } from '@/lib/pendingCoupon';
import { saveGift } from '@/lib/giftOffer';

jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
jest.mock('@/context/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('qrcode.react', () => ({ QRCodeSVG: ({ value }: { value: string }) => <svg data-testid="qr" data-value={value} /> }));
jest.mock('@/lib/analytics', () => ({ capture: jest.fn() }));

const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
const OFFER = { slug: 'new-year', headline: '', state: 'open' as const, minOrder: 25000, endsAt: '2026-12-31T18:29:59.000Z' };
const COUPON = () => ({ code: 'VYSH14128', firstName: 'Vyshnav', expiresAt: inHours(168) });
const post = apiClient.post as jest.Mock;
const get = apiClient.get as jest.Mock;
const signedIn = (user: object | null) =>
  (useAuth as jest.Mock).mockReturnValue({ user, isAuthenticated: !!user, isLoading: false });
const customer = (over = {}) => ({ _id: 'u1', name: 'Vyshnav K', email: 'v@example.com', isVerified: true, accountType: 'individual', ...over });

const show = (offer: object = {}, source = 'instagram') => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <GiftLanding offer={{ ...OFFER, ...offer }} source={source} />
  </QueryClientProvider>,
);
const fill = (name = 'Vyshnav K', phone = '98470 12314', email = 'v@example.com') => {
  fireEvent.change(screen.getByLabelText('Full name'), { target: { value: name } });
  fireEvent.change(screen.getByLabelText('Phone number'), { target: { value: phone } });
  fireEvent.change(screen.getByLabelText('Email address'), { target: { value: email } });
};
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Generate My Coupon' }));

describe('GiftLanding', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
    signedIn(null);
    get.mockResolvedValue({ coupon: null });
  });

  it('form → coupon: sends the details once and reveals the code', async () => {
    post.mockResolvedValue({ coupon: COUPON() });
    const { container } = show();
    fill();
    submit();
    fireEvent.submit(screen.getByRole('form', { name: 'Get your coupon' }));
    expect(await screen.findByText('Your coupon is ready')).toBeInTheDocument();
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/qr-offers/new-year/coupons', expect.objectContaining({
      name: 'Vyshnav K', phone: '98470 12314', email: 'v@example.com', source: 'instagram', promoOptIn: false,
      requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    }));
    await waitFor(() => expect(screen.getByText('Coupon code VYSH14128')).toBeInTheDocument(), { timeout: 4000 });
    expect(readPendingCoupon()).toBe('VYSH14128');
    expect(screen.getByRole('link', { name: 'Log in to use it' })).toHaveAttribute('href', '/login?redirect=%2Fgift%2Fnew-year');
    expect(container.textContent).not.toContain('%');
  });

  it('puts no name, phone, email or code in analytics', async () => {
    post.mockResolvedValue({ coupon: COUPON() });
    show(); fill(); submit();
    await screen.findByText('Your coupon is ready');
    expect(capture).toHaveBeenCalledWith('qr_coupon_created', { campaign: 'new-year', source: 'instagram' });
    expect(JSON.stringify((capture as jest.Mock).mock.calls)).not.toMatch(/vysh|98470|example/i);
  });

  it('keeps it a surprise, and counts down in boxes to the last minute of 31 December', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-23T11:05:50.000Z'));
    try {
      show();
      expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('There’s a surprise waiting for you.');
      expect(document.body.textContent).not.toMatch(/your name on it/i);
      const timer = screen.getByRole('timer', { name: /Offer ends in 11:59 pm, 31 Dec 2026/i });
      expect(timer).toHaveTextContent('08Days07Hours24Min09Sec');
      act(() => { jest.advanceTimersByTime(1000); });
      expect(timer).toHaveTextContent('08Days07Hours24Min08Sec');
    } finally { jest.useRealTimers(); }
  });

  it('the offers box starts unticked', () => {
    show();
    expect(screen.getByRole('checkbox')).not.toBeChecked();
  });

  it('says what is wrong before asking the server', () => {
    show();
    fill('V', '12345', 'nope');
    submit();
    expect(post).not.toHaveBeenCalled();
    expect(screen.getByText('Please enter your full name.')).toBeInTheDocument();
    expect(screen.getByText('Please enter a 10-digit Indian mobile number.')).toBeInTheDocument();
    expect(screen.getByText('Please enter a valid email address.')).toBeInTheDocument();
    expect(screen.getByLabelText('Full name')).toHaveFocus();
  });

  it('a lost reply can be retried with the same request id, so it stays one coupon', async () => {
    post.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce({ coupon: COUPON() });
    show(); fill(); submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('Check your connection');
    submit();
    await screen.findByText('Your coupon is ready');
    expect(post.mock.calls[0][1].requestId).toBe(post.mock.calls[1][1].requestId);
  });

  it('shows the server’s refusal and the way in for someone who already has one', async () => {
    post.mockRejectedValue(new ApiError(409, 'This email has already been used to get a coupon.', '/x'));
    show(); fill(); submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('This email has already been used to get a coupon.');
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login?redirect=%2Fgift%2Fnew-year');
    expect(screen.getByRole('button', { name: 'Generate My Coupon' })).toBeEnabled();
  });

  it('back from login with the right email: shows their coupon and sends them shopping', async () => {
    signedIn(customer());
    get.mockResolvedValue({ coupon: COUPON() });
    show();
    expect(await screen.findByText(/That’s the right email/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Shop now' })).toHaveAttribute('href', '/products');
  });

  it('a saved card with an old end time takes the new one from the server after login', async () => {
    const moved = { ...COUPON(), expiresAt: inHours(100) };
    saveGift('new-year', { ...moved, expiresAt: inHours(-1) });
    signedIn(customer());
    get.mockResolvedValue({ coupon: moved });
    show();
    expect(await screen.findByText('Your coupon is ready')).toBeInTheDocument();
    expect(screen.queryByText('This coupon has expired')).toBeNull();
    expect(JSON.parse(window.localStorage.getItem('autobacs:gift:new-year')!).expiresAt).toBe(moved.expiresAt);
    expect(readPendingCoupon()).toBe('VYSH14128');
  });

  it.each([['open', 'Log in to check', '/login?redirect=%2Fgift%2Fnew-year'], ['closed', 'Browse the shop', '/products']])(
    'a saved card that ran out, not signed in, offer %s: %s', (state, name, href) => {
      saveGift('new-year', { ...COUPON(), expiresAt: inHours(-1) });
      show({ state });
      expect(screen.getByText('This coupon has expired')).toBeInTheDocument();
      expect(screen.getByRole('link', { name })).toHaveAttribute('href', href);
    },
  );

  it('signed in with a different email: says so', async () => {
    saveGift('new-year', COUPON());
    signedIn(customer({ email: 'other@example.com' }));
    show();
    expect(await screen.findByText(/not the email this coupon was made for/)).toBeInTheDocument();
  });

  it('a failed check never accuses them of using the wrong email', async () => {
    saveGift('new-year', COUPON());
    signedIn(customer());
    get.mockRejectedValue(new Error('down'));
    show();
    await screen.findByText('Your coupon is ready');
    await waitFor(() => expect(get).toHaveBeenCalled());
    expect(screen.queryByText(/not the email this coupon was made for/)).toBeNull();
  });

  it.each([
    [{ isVerified: false }, 'Confirm your email address first'],
    [{ accountType: 'enterprise' }, 'Gift coupons only work on personal accounts'],
  ])('signed in as %j: explains what stops the coupon', async (over, text) => {
    saveGift('new-year', COUPON());
    signedIn(customer(over));
    show();
    expect(await screen.findByText(new RegExp(text))).toBeInTheDocument();
  });

  it('runs out in front of the visitor', async () => {
    jest.useFakeTimers();
    try {
      saveGift('new-year', { ...COUPON(), expiresAt: new Date(Date.now() + 2000).toISOString() });
      show();
      expect(screen.getByText('Your coupon is ready')).toBeInTheDocument();
      act(() => { jest.advanceTimersByTime(3000); });
      expect(screen.getByText('This coupon has expired')).toBeInTheDocument();
    } finally { jest.useRealTimers(); }
  });

  it.each([['soon', 'This offer has not started yet'], ['full', 'All coupons have been given out'], ['closed', 'This offer has ended']])('%s: no form', (state, text) => {
    show({ state });
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByLabelText('Full name')).toBeNull();
  });

  describe('details already known', () => {
    const DETAILS = { name: 'Vyshnav K', email: 'v@example.com', phone: '9847012314' };

    it('signed in with everything: all boxes are filled, and one press makes the coupon', async () => {
      signedIn(customer());
      get.mockResolvedValue({ coupon: null, details: DETAILS });
      post.mockResolvedValue({ coupon: COUPON() });
      show();
      expect(await screen.findByText(/just press the button/)).toBeInTheDocument();
      expect(screen.getByLabelText('Full name')).toHaveValue('Vyshnav K');
      expect(screen.getByLabelText('Phone number')).toHaveValue('9847012314');
      expect(screen.getByLabelText('Email address')).toHaveValue('v@example.com');
      expect(screen.getByLabelText('Email address')).toHaveAttribute('readonly');
      submit();
      fireEvent.submit(screen.getByRole('form', { name: 'Get your coupon' }));
      await screen.findByText('Your coupon is ready');
      expect(post).toHaveBeenCalledTimes(1);
      expect(post.mock.calls[0][1]).toMatchObject(DETAILS);
      // Their own coupon: never told it belongs to another email.
      expect(screen.getByText(/That’s the right email/)).toBeInTheDocument();
      expect(screen.queryByText(/not the email this coupon was made for/)).toBeNull();
    });

    it('signed in without a phone: only that is asked for', async () => {
      signedIn(customer());
      get.mockResolvedValue({ coupon: null, details: { ...DETAILS, phone: '' } });
      show();
      expect(await screen.findByText('Please add your phone number. The rest is from your account.')).toBeInTheDocument();
      submit();
      expect(screen.getByLabelText('Phone number')).toHaveFocus();
      expect(screen.getByText('Please enter a 10-digit Indian mobile number.')).toBeInTheDocument();
      expect(screen.queryByText('Please enter your full name.')).toBeNull();
      expect(post).not.toHaveBeenCalled();
    });

    it('cannot make a second one while it is still finding the first', async () => {
      signedIn(customer());
      let answer: (v: unknown) => void = () => {};
      get.mockReturnValue(new Promise((r) => { answer = r; }));
      show();
      expect(screen.getByRole('button', { name: 'Generate My Coupon' })).toBeDisabled();
      fireEvent.submit(screen.getByRole('form', { name: 'Get your coupon' }));
      await act(async () => answer({ coupon: COUPON(), details: DETAILS }));
      expect(await screen.findByText('Your coupon is ready')).toBeInTheDocument();
      expect(screen.queryByLabelText('Full name')).toBeNull();
      expect(post).not.toHaveBeenCalled();
    });

    it('when the details cannot be fetched, the form still works with the name and email', async () => {
      signedIn(customer());
      get.mockRejectedValue(new Error('down'));
      show();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Generate My Coupon' })).toBeEnabled());
      expect(screen.getByLabelText('Email address')).toHaveValue('v@example.com');
      expect(screen.getByLabelText('Phone number')).toHaveValue('');
    });

    it('does not overwrite what they typed while it loads', async () => {
      signedIn(customer());
      let answer: (v: unknown) => void = () => {};
      get.mockReturnValue(new Promise((r) => { answer = r; }));
      show();
      fireEvent.change(screen.getByLabelText('Phone number'), { target: { value: '9000000001' } });
      await act(async () => answer({ coupon: null, details: DETAILS }));
      await screen.findByText(/just press the button/);
      expect(screen.getByLabelText('Phone number')).toHaveValue('9000000001');
    });

    it('nothing of the last person stays when someone else signs in, or they sign out', async () => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const ui = () => <QueryClientProvider client={client}><GiftLanding offer={OFFER} source="" /></QueryClientProvider>;
      signedIn(customer());
      get.mockResolvedValue({ coupon: null, details: DETAILS });
      const { rerender } = render(ui());
      await screen.findByDisplayValue('9847012314');
      get.mockResolvedValue({ coupon: null, details: { name: 'Asha', email: 'a@example.com', phone: '' } });
      signedIn(customer({ _id: 'u2', name: 'Asha', email: 'a@example.com' }));
      rerender(ui());
      expect(await screen.findByDisplayValue('a@example.com')).toBeInTheDocument();
      expect(screen.getByLabelText('Phone number')).toHaveValue('');
      signedIn(null);
      rerender(ui());
      for (const label of ['Full name', 'Phone number', 'Email address']) expect(screen.getByLabelText(label)).toHaveValue('');
    });

    it('not signed in: empty boxes and a sign-in that comes back here with the source', () => {
      show({}, 'home');
      expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login?redirect=%2Fgift%2Fnew-year%3Fs%3Dhome');
      expect(screen.getByLabelText('Email address')).not.toHaveAttribute('readonly');
      expect(get).not.toHaveBeenCalled();
    });

    it('already has a coupon but never confirmed the email: told how to see it', async () => {
      signedIn(customer({ isVerified: false }));
      get.mockResolvedValue({ coupon: null, details: DETAILS });
      post.mockRejectedValue(new ApiError(409, 'This email has already been used to get a coupon.', '/x'));
      show();
      await screen.findByText(/just press the button/);
      submit();
      expect(await screen.findByRole('link', { name: 'Confirm your email' })).toHaveAttribute('href', '/profile');
    });
  });

  it('shows the steps, this page’s own QR and the shop button', () => {
    show({ qrOpensHere: true });
    const steps = within(screen.getByRole('list', { name: 'How to get your coupon' })).getAllByRole('listitem');
    // Nobody has to sign in to get a coupon, so the steps never say so.
    expect(steps.map((li) => li.textContent)).toEqual(['1Fill in your details', '2Generate your coupon', '3Shop']);
    expect(steps[0]).toHaveAttribute('aria-current', 'step');
    expect(screen.getByTestId('qr').dataset.value).toMatch(/^https?:\/\/[^/]+\/q\/new-year\?s=page$/);
    expect(screen.getByRole('link', { name: 'Shop now' })).toHaveAttribute('href', '/products');
  });

  it('signed in: the first step is to check the details, and with a coupon only shopping is left', async () => {
    signedIn(customer());
    get.mockResolvedValue({ coupon: COUPON(), details: null });
    show();
    const steps = () => within(screen.getByRole('list', { name: 'How to get your coupon' })).getAllByRole('listitem');
    expect(steps()[0]).toHaveTextContent('Check your details');
    await waitFor(() => expect(steps()[2]).toHaveAttribute('aria-current', 'step'));
    expect(steps()[0]).toHaveTextContent('(done)');
  });

  it.each([[{ qrOpensHere: false }], [{ state: 'full', qrOpensHere: true }]])('%j: no QR that leads nowhere useful', (over) => {
    show(over);
    expect(screen.queryByTestId('qr')).toBeNull();
  });

  it('a shared phone: the next person can use their own details', () => {
    saveGift('new-year', COUPON());
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Not Vyshnav?' }));
    expect(screen.getByLabelText('Full name')).toHaveValue('');
    expect(window.localStorage.getItem('autobacs:gift:new-year')).toBeNull();
  });
});
