/**
 * The home page testimonial slider.
 *
 * jsdom has no layout: every element reports a height of 0, so the "is this
 * quote actually cut off?" measurement has to be faked here. That is the point
 * of the first block — the button must appear for a clipped quote and NOT for a
 * short one, because a "View full review" link that opens the same two lines
 * already on screen is worse than no link.
 *
 * The rest pins the behaviour that is easy to delete by accident: every flagged
 * testimonial is rendered (the old grid silently showed three), and the
 * auto-advance stops when someone is reading.
 */
import { render, screen, act, fireEvent } from '@testing-library/react';
import ReviewStrip from './ReviewStrip';
import type { StoreReview } from './storeData';

const NOW = Date.parse('2026-12-11T12:00:00Z');
const daysAgo = (d: number) => new Date(NOW - d * 86400000).toISOString();

const review = (over: Partial<StoreReview> = {}): StoreReview => ({
  quote: 'Great kit, solid fitment.',
  name: 'Anil',
  rating: 5,
  verified: true,
  ...over,
});

/** Make every quote report as overflowing (or not), since jsdom lays out nothing. */
function setQuoteOverflow(overflowing: boolean) {
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
    configurable: true,
    get() { return this.hasAttribute('data-quote') && overflowing ? 200 : 0; },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get() { return 0; },
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  window.matchMedia = jest.fn().mockReturnValue({
    matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn(),
  }) as unknown as typeof window.matchMedia;
  Element.prototype.scrollTo = jest.fn();
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('ReviewStrip', () => {
  it('renders nothing when no review has been flagged as a testimonial', () => {
    const { container } = render(<ReviewStrip now={NOW} reviews={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows every testimonial, not just the first three', () => {
    setQuoteOverflow(false);
    const many = Array.from({ length: 7 }, (_, i) => review({ name: `Person ${i}` }));
    render(<ReviewStrip now={NOW} reviews={many} />);
    expect(screen.getAllByText(/^Person \d$/)).toHaveLength(7);
  });

  it('offers the full text only when the quote is actually cut off', () => {
    setQuoteOverflow(true);
    const { unmount } = render(<ReviewStrip now={NOW} reviews={[review({ quote: 'x'.repeat(900) })]} />);
    expect(screen.getByRole('button', { name: /read more/i })).toBeInTheDocument();
    unmount();

    setQuoteOverflow(false);
    render(<ReviewStrip now={NOW} reviews={[review({ quote: 'Short one.' })]} />);
    expect(screen.queryByRole('button', { name: /read more/i })).not.toBeInTheDocument();
  });

  it('opens the whole review in a dialog, and closes again', () => {
    setQuoteOverflow(true);
    const long = 'The fitment was clean and factory like. '.repeat(12);
    render(<ReviewStrip now={NOW} reviews={[review({ quote: long, name: 'KP' })]} />);

    fireEvent.click(screen.getByRole('button', { name: /read more/i }));
    const dialog = screen.getByRole('dialog', { name: /review by kp/i });
    expect(dialog).toHaveTextContent('The fitment was clean and factory like.');

    fireEvent.click(screen.getByRole('button', { name: /^close$/i }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('advances on its own, and stops while someone is reading', () => {
    setQuoteOverflow(false);
    render(<ReviewStrip now={NOW} reviews={[review({ name: 'A' }), review({ name: 'B' })]} />);
    const track = screen.getByRole('group', { name: /2 customer reviews/i });

    act(() => { jest.advanceTimersByTime(7000); });
    expect(track.scrollTo).toHaveBeenCalled();

    (track.scrollTo as jest.Mock).mockClear();
    fireEvent.mouseEnter(track);
    act(() => { jest.advanceTimersByTime(12000); });
    expect(track.scrollTo).not.toHaveBeenCalled();

    fireEvent.mouseLeave(track);
    act(() => { jest.advanceTimersByTime(7000); });
    expect(track.scrollTo).toHaveBeenCalled();
  });

  it('never moves on its own for a visitor who asked for reduced motion', () => {
    setQuoteOverflow(false);
    window.matchMedia = jest.fn().mockReturnValue({
      matches: true, addEventListener: jest.fn(), removeEventListener: jest.fn(),
    }) as unknown as typeof window.matchMedia;

    render(<ReviewStrip now={NOW} reviews={[review({ name: 'A' }), review({ name: 'B' })]} />);
    const track = screen.getByRole('group', { name: /2 customer reviews/i });
    act(() => { jest.advanceTimersByTime(30000); });
    expect(track.scrollTo).not.toHaveBeenCalled();
  });

  it('reads like a review card: name, "2 weeks ago", stars, verified badge', () => {
    setQuoteOverflow(false);
    render(<ReviewStrip now={NOW} reviews={[review({ name: 'anshad', date: daysAgo(15) })]} />);
    expect(screen.getByText('anshad')).toBeInTheDocument();
    const when = screen.getByText('2 weeks ago');
    expect(when.tagName).toBe('TIME');
    expect(when).toHaveAttribute('datetime', daysAgo(15));
    expect(screen.getByRole('img', { name: /5\.0 out of 5 stars/i })).toBeInTheDocument();
    expect(screen.getByText('Verified purchase')).toBeInTheDocument();
  });

  it('shows no date at all when the review has none, rather than a made-up one', () => {
    setQuoteOverflow(false);
    const { container } = render(<ReviewStrip now={NOW} reviews={[review()]} />);
    expect(container.querySelector('time')).toBeNull();
  });

  it('heads the section with the site-wide score when there is one', () => {
    setQuoteOverflow(false);
    render(<ReviewStrip now={NOW} reviews={[review()]} summary={{ average: 4.8, count: 1234 }} />);
    expect(screen.getByRole('heading', { name: 'Customer reviews' })).toBeInTheDocument();
    expect(screen.getByText('4.8')).toBeInTheDocument();
    expect(screen.getByText(/based on 1,234 reviews/i)).toBeInTheDocument();
  });

  it('shows no score without a summary', () => {
    setQuoteOverflow(false);
    render(<ReviewStrip now={NOW} reviews={[review()]} />);
    expect(screen.queryByText(/based on/i)).not.toBeInTheDocument();
  });

  it('never claims to be Google reviews; links to Google only when we have the real link', () => {
    setQuoteOverflow(false);
    const { container, unmount } = render(<ReviewStrip now={NOW} reviews={[review()]} summary={{ average: 4.8, count: 50 }} />);
    expect(container).not.toHaveTextContent(/google/i);
    expect(screen.getByRole('link', { name: /write a review/i })).toHaveAttribute('href', '/orders');
    unmount();

    const url = 'https://g.page/r/example/review';
    render(<ReviewStrip now={NOW} reviews={[review()]} googleReviewUrl={url} />);
    const g = screen.getByRole('link', { name: /review us on google/i });
    expect(g).toHaveAttribute('href', url);
    expect(g).toHaveAttribute('rel', expect.stringContaining('noopener'));
  });

  it('arrows move one card and stop the auto-advance', () => {
    setQuoteOverflow(false);
    Element.prototype.scrollBy = jest.fn();
    // jsdom lays nothing out, so the track would look scrolled to its end and
    // the "More reviews" arrow would be disabled. Give it room to scroll.
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get: () => 1000 });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 300 });
    render(<ReviewStrip now={NOW} reviews={[review({ name: 'A' }), review({ name: 'B' }), review({ name: 'C' })]} />);
    const track = screen.getByRole('group', { name: /3 customer reviews/i });

    fireEvent.click(screen.getByRole('button', { name: /more reviews/i }));
    expect(track.scrollBy).toHaveBeenCalled();

    (track.scrollTo as jest.Mock).mockClear();
    act(() => { jest.advanceTimersByTime(30000); });
    expect(track.scrollTo).not.toHaveBeenCalled();
    delete (HTMLElement.prototype as { scrollWidth?: number }).scrollWidth;
    delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
  });

  it('has no arrows for a single review', () => {
    setQuoteOverflow(false);
    render(<ReviewStrip now={NOW} reviews={[review()]} />);
    expect(screen.queryByRole('button', { name: /more reviews/i })).not.toBeInTheDocument();
  });

  it('links each card to the product it reviews, and leaves the link out when there is none', () => {
    setQuoteOverflow(false);
    render(
      <ReviewStrip
        now={NOW}
        reviews={[
          review({ name: 'A', product: { name: 'Hilux GR Kit', href: '/products/hilux-gr-kit' } }),
          review({ name: 'B' }),
        ]}
      />,
    );
    expect(screen.getByRole('link', { name: 'Hilux GR Kit' })).toHaveAttribute('href', '/products/hilux-gr-kit');
    // Only the product link and "Write a review": the second card adds none.
    expect(screen.getAllByRole('link')).toHaveLength(2);
  });
});
