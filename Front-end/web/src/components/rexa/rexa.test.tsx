import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import RexaChat, { historyFrom, moodAfterReply, STARTERS, RIDES, CHAT_STORAGE_KEY, type Turn } from './RexaChat';
import { moodForDraft, wordsFor, REXA } from './rexaCharacter';
import { MOOD_IMAGE, XMAS_MOOD_IMAGE, XMAS_SPIN, moodImage } from './rexaMoods';
import RexaDancer, { SPIN_FRAME_MS } from './RexaDancer';
import { REXA_INTRO_MS, REXA_INTRO_SRC, shouldPlayIntro } from './RexaIntro';
import { FestivalThemeProvider } from '@/components/festival/FestivalThemeContext';
import { safeMore } from './rexaApi';
import { playRexaHello, pickRexaVoice, _resetRexaSound, SOUND_STORAGE_KEY } from './rexaSound';
import RexaText from './RexaText';
import AssistantSlot, { whenIdleOrInteract } from './AssistantSlot';
import ContactFab from '@/components/layout/ContactFab';
import { OPEN_HELP_BOT_EVENT } from '@/components/help/helpBotVisibility';
import { _resetRexaAvailability, setRexaAvailability, getRexaAvailability } from './rexaAvailability';

let pathname = '/';
jest.mock('next/navigation', () => ({ usePathname: () => pathname }));
jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
jest.mock('next/image', () => ({
  __esModule: true,
  // eslint-disable-next-line @next/next/no-img-element
  default: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} />,
}));
// next/dynamic → the real component, synchronously (the chunk split is a build concern).
jest.mock('next/dynamic', () => ({
  __esModule: true,
  default: () => function DynamicRexa() { return <div data-testid="rexa-chat-stub" />; },
}));
jest.mock('@/components/help/HelpBot', () => ({ __esModule: true, default: () => <div data-testid="help-bot" /> }));
jest.mock('@/lib/analytics', () => ({ capture: jest.fn() }));
const mockRev = jest.fn();
jest.mock('./rexaSound', () => {
  const actual = jest.requireActual('./rexaSound');
  return { ...actual, playRexaHello: (...a: unknown[]) => { mockRev(...a); return actual.playRexaHello(...a); } };
});
jest.mock('@/lib/gtm', () => ({ pushToGtm: jest.fn() }));
jest.mock('@/lib/http/tokenManager', () => ({
  tokenManager: { ensureCsrfToken: jest.fn().mockResolvedValue(undefined), getHeaders: () => ({ 'X-XSRF-TOKEN': 't' }) },
}));

const ev = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
function sseResponse(text: string) {
  const enc = new TextEncoder();
  const mid = Math.floor(text.length / 2);
  const chunks = [text.slice(0, mid), text.slice(mid)];
  return {
    ok: true,
    status: 200,
    body: { getReader: () => ({ read: async () => (chunks.length ? { done: false, value: enc.encode(chunks.shift()) } : { done: true, value: undefined }) }) },
  };
}
const statusResponse = (body: unknown) => ({ ok: true, status: 200, json: async () => body });

const fetchMock = jest.fn();
beforeEach(() => {
  pathname = '/';
  fetchMock.mockReset();
  (global as unknown as { fetch: typeof fetchMock }).fetch = fetchMock;
  window.sessionStorage.clear();
  window.localStorage.clear();
  mockRev.mockClear();
  _resetRexaSound();
  _resetRexaAvailability();
  Element.prototype.scrollIntoView = jest.fn();
  window.matchMedia = window.matchMedia || ((() => ({ matches: false })) as unknown as typeof window.matchMedia);
});

/** Routes status calls and one streamed answer. */
function serve(stream: string, status = { enabled: true, signedIn: false }) {
  fetchMock.mockImplementation(async (url: string) => (String(url).includes('/rexa/status') ? statusResponse(status) : sseResponse(stream)));
}

async function openPanel() {
  render(<RexaChat />);
  act(() => { window.dispatchEvent(new Event(OPEN_HELP_BOT_EVENT)); });
  return screen.findByTestId('rexa-panel');
}

describe('RexaChat', () => {
  it('opens on the shared help event with Rexa winking hello, the starters and the big-ride chips', async () => {
    serve('');
    await openPanel();
    expect(screen.getByTestId('rexa-mood')).toHaveAttribute('data-mood', 'greeting');
    expect(screen.getByRole('heading', { name: /Yo rider/ })).toBeInTheDocument();
    for (const s of STARTERS) expect(screen.getByRole('button', { name: s })).toBeInTheDocument();
    for (const r of ['Hilux', 'Fortuner', 'Endeavour', 'Defender', 'BMW']) {
      expect(RIDES.some((x) => x.label === r)).toBe(true);
      expect(screen.getByRole('button', { name: r })).toBeInTheDocument();
    }
  });

  it('says hi on open, and the mute button silences it and is remembered', async () => {
    serve('');
    await openPanel();
    expect(mockRev).toHaveBeenCalledTimes(1);
    const sound = screen.getByTestId('rexa-sound');
    expect(sound).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(sound);
    expect(sound).toHaveAttribute('aria-pressed', 'false');
    expect(window.localStorage.getItem(SOUND_STORAGE_KEY)).toBe('off');
    expect(playRexaHello()).toBe(false); // muted: no sound at all
  });

  it('her face reacts while the shopper types', async () => {
    serve('');
    await openPanel();
    const box = screen.getByLabelText('Ask Rexa a question');
    const mood = () => screen.getByTestId('rexa-mood').getAttribute('data-mood');
    fireEvent.change(box, { target: { value: 'I drive a Hilux' } });
    expect(mood()).toBe('oh');
    expect(screen.getByText('Ooh, typing… I’m watching 👀')).toBeInTheDocument();
    fireEvent.change(box, { target: { value: 'my order came damaged' } });
    expect(mood()).toBe('sorry');
    fireEvent.change(box, { target: { value: 'haha nice' } });
    expect(mood()).toBe('laugh');
    fireEvent.change(box, { target: { value: '' } });
    expect(mood()).toBe('greeting');
  });

  it('streams the answer, shows server-built product cards with their price, and ends excited', async () => {
    serve(
      ev('status', { phase: 'thinking' })
      + ev('status', { phase: 'looking', tool: 'what_fits_my_car' })
      + ev('delta', { text: 'For your **Thar**, ' })
      + ev('delta', { text: 'these mats fit.' })
      + ev('cards', { products: [{ id: 'p1', name: 'Thar 7D Floor Mats', brand: 'Autobacs', price: 4499, mrp: 5999, stock: 'in', href: '/products/thar-mats', image: null }], more: { href: '/products/search?q=Thar%20floor%20mats', total: 24 } })
      + ev('done', { mood: 'happy' }),
    );
    await openPanel();
    fireEvent.click(screen.getByRole('button', { name: /^Thar$/ }));
    expect(await screen.findByText('these mats fit.', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('Thar', { selector: 'strong' })).toBeInTheDocument();
    const card = await screen.findByTestId('rexa-card');
    expect(card).toHaveAttribute('href', '/products/thar-mats');
    expect(card).toHaveTextContent('₹4,499');
    expect(card).toHaveTextContent('₹5,999');
    expect(card).toHaveTextContent('25% off');
    // "Show all" opens the store's own search page for the same thing.
    const seeAll = screen.getByTestId('rexa-see-all');
    expect(seeAll).toHaveAttribute('href', '/products/search?q=Thar%20floor%20mats');
    expect(seeAll).toHaveTextContent('Show all results');
    expect(screen.getByRole('link', { name: /See all results/ })).toHaveAttribute('href', '/products/search?q=Thar%20floor%20mats');
    expect(card).toHaveTextContent('In stock');
    await waitFor(() => expect(screen.getByTestId('rexa-mood')).toHaveAttribute('data-mood', 'wow'));
    // The question went with the CSRF header, and no history on the first turn.
    const [, init] = fetchMock.mock.calls.find(([u]) => String(u).includes('/rexa/chat/stream'))!;
    expect(init.headers['X-XSRF-TOKEN']).toBe('t');
    expect(JSON.parse(init.body)).toEqual({ message: 'What fits my Mahindra Thar?', history: [] });
    fireEvent.click(screen.getByTestId('rexa-see-all'));
    expect(screen.queryByTestId('rexa-panel')).not.toBeInTheDocument(); // the chat steps aside for the results
  });

  it('a replaced answer shows the safe text, looks sorry and offers the team on WhatsApp', async () => {
    serve(
      ev('delta', { text: 'The mats are a steal ' })
      + ev('replace', { text: 'I could not double-check that answer.' })
      + ev('actions', { team: true, signIn: false })
      + ev('done', { mood: 'sorry' }),
    );
    await openPanel();
    fireEvent.change(screen.getByLabelText('Ask Rexa a question'), { target: { value: 'price?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('I could not double-check that answer.')).toBeInTheDocument();
    expect(screen.queryByText(/a steal/)).not.toBeInTheDocument();
    const team = screen.getAllByRole('link', { name: /Talk to our team/ });
    expect(team[0]).toHaveAttribute('href', expect.stringContaining('https://wa.me/919895413505'));
    await waitFor(() => expect(screen.getByTestId('rexa-mood')).toHaveAttribute('data-mood', 'sorry'));
  });

  it('a guest asking for an order gets a Sign in link back to this page', async () => {
    pathname = '/products/thar-mats';
    serve(ev('delta', { text: 'Please sign in.' }) + ev('actions', { team: false, signIn: true }) + ev('done', { mood: 'happy' }));
    await openPanel();
    fireEvent.click(screen.getByRole('button', { name: /Where’s my order at/ }));
    expect(await screen.findByRole('link', { name: /Sign in/ })).toHaveAttribute('href', '/login?redirect=%2Fproducts%2Fthar-mats');
  });

  it('an error (limit, off) is shown kindly, never thrown', async () => {
    serve(ev('error', { code: 'limit', message: 'You have asked a lot today!' }) + ev('actions', { team: true, signIn: false }));
    await openPanel();
    fireEvent.click(screen.getByRole('button', { name: /Where’s my order at/ }));
    expect(await screen.findByText('You have asked a lot today!')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('rexa-mood')).toHaveAttribute('data-mood', 'oh'));
  });

  it('keeps the chat for the tab and sends only plain earlier text back', async () => {
    serve(ev('delta', { text: 'Sure.' }) + ev('done', { mood: 'happy' }));
    await openPanel();
    fireEvent.click(screen.getByRole('button', { name: /Where’s my order at/ }));
    await screen.findByText('Sure.');
    await waitFor(() => expect(JSON.parse(window.sessionStorage.getItem(CHAT_STORAGE_KEY) || '[]')).toHaveLength(2));
  });

  it('is not on admin, checkout or cart pages', () => {
    pathname = '/checkout';
    const { container } = render(<RexaChat />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('historyFrom', () => {
  it('drops pending and error turns and maps roles', () => {
    const turns: Turn[] = [
      { id: 1, from: 'you', text: 'mats?' },
      { id: 2, from: 'rexa', text: 'Here.', cards: [] },
      { id: 3, from: 'you', text: 'more?' },
      { id: 4, from: 'rexa', text: 'Busy', error: true },
      { id: 5, from: 'rexa', text: '', pending: true },
    ];
    expect(historyFrom(turns)).toEqual([
      { role: 'user', text: 'mats?' }, { role: 'assistant', text: 'Here.' }, { role: 'user', text: 'more?' },
    ]);
  });
});

describe('RexaText', () => {
  it('renders bold and bullets, and never a link', () => {
    const { container } = render(<RexaText text={'**Thar** mats\n• fits well\nsee https://evil.example'} />);
    expect(container.querySelector('strong')).toHaveTextContent('Thar');
    expect(container.querySelector('a')).toBeNull();
    expect(container).toHaveTextContent('fits well');
  });
});

describe('AssistantSlot', () => {
  it('renders nothing until idle, then Rexa when the server says she is on', async () => {
    fetchMock.mockResolvedValue(statusResponse({ enabled: true, signedIn: false }));
    render(<AssistantSlot />);
    expect(screen.queryByTestId('help-bot')).toBeNull();
    act(() => { window.dispatchEvent(new Event('pointerdown')); });
    expect(await screen.findByTestId('rexa-chat-stub')).toBeInTheDocument();
    expect(window.sessionStorage.getItem('rexa:available')).toBe('on');
  });

  it('falls back to the FAQ help bot when she is off or the call fails', async () => {
    fetchMock.mockRejectedValue(new Error('network'));
    render(<AssistantSlot />);
    act(() => { window.dispatchEvent(new Event('keydown')); });
    expect(await screen.findByTestId('help-bot')).toBeInTheDocument();
  });

  it('remembers the answer for the tab: no second status call', () => {
    window.sessionStorage.setItem('rexa:available', 'off');
    render(<AssistantSlot />);
    expect(screen.getByTestId('help-bot')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('whenIdleOrInteract runs once', () => {
    const fn = jest.fn();
    whenIdleOrInteract(fn);
    act(() => { window.dispatchEvent(new Event('scroll')); window.dispatchEvent(new Event('keydown')); });
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('ContactFab with Rexa', () => {
  it('the phone Chat button wears Rexa\'s face when she is on', () => {
    act(() => setRexaAvailability('on'));
    expect(getRexaAvailability()).toBe('on');
    render(<ContactFab />);
    const btn = screen.getByTestId('contact-fab-chat');
    expect(btn).toHaveAttribute('aria-label', 'Chat with Rexa, our shopping assistant');
    expect(btn.querySelector('img')).toHaveAttribute('src', '/images/rexa/cool.webp');
  });

  it('keeps the plain chat icon when she is off', () => {
    act(() => setRexaAvailability('off'));
    render(<ContactFab />);
    expect(screen.getByTestId('contact-fab-chat')).toHaveAttribute('aria-label', 'Chat with us');
  });
});

describe('moodForDraft', () => {
  it.each([
    ['', null],
    ['   ', null],
    ['Toyota Fortuner bull bar', 'oh'],
    ['BMW X5', 'oh'],
    ['lift kit for thar', 'cool'],
    ['how much is it', 'sass'],
    ['omg this is awesome', 'wow'],
    ['amazon has it cheaper elsewhere', 'mad'],
    ['my stock bumper is sad', 'sass'],
    ['is it in stock', 'thinking'],
    ['ok', 'meh'],
    ['hmm.', 'meh'],
    ['merry christmas rexa', 'greeting'],
    ['track my order', 'looking'],
    ['hey', 'happy'],
    ['refund please', 'sorry'],
    ['something for my car', 'thinking'],
  ])('%p -> %p', (draft, mood) => {
    expect(moodForDraft(draft)).toBe(mood);
  });
});

describe('rexaSound', () => {
  const voice = (name: string, lang = 'en-US') => ({ name, lang }) as SpeechSynthesisVoice;

  it('is silent (and never throws) where speech is missing', () => {
    expect(playRexaHello()).toBe(false);
  });

  it('only ever picks a girl’s voice, Indian English first; none → silent', () => {
    expect(pickRexaVoice([voice('Daniel', 'en-GB'), voice('Samantha'), voice('Veena', 'en-IN')])?.name).toBe('Veena');
    expect(pickRexaVoice([voice('Microsoft David'), voice('Microsoft Zira')])?.name).toBe('Microsoft Zira');
    expect(pickRexaVoice([voice('Google US English')])?.name).toBe('Google US English');
    expect(pickRexaVoice([voice('Daniel', 'en-GB'), voice('Alex'), voice('Rishi', 'en-IN')])).toBeNull();
    expect(pickRexaVoice([voice('Amélie', 'fr-CA')])).toBeNull();
  });

  it('says a hello line in her voice, then not again within 20 seconds', () => {
    const spoken: { text: string; voice: SpeechSynthesisVoice | null; pitch: number }[] = [];
    class FakeUtterance { voice: SpeechSynthesisVoice | null = null; lang = ''; pitch = 1; rate = 1; volume = 1; constructor(public text: string) {} }
    const synth = {
      getVoices: () => [voice('Alex'), voice('Samantha')],
      speak: (u: FakeUtterance) => spoken.push({ text: u.text, voice: u.voice, pitch: u.pitch }),
      cancel: jest.fn(), addEventListener: jest.fn(), removeEventListener: jest.fn(),
    };
    const w = window as unknown as { speechSynthesis?: unknown; SpeechSynthesisUtterance?: unknown };
    w.speechSynthesis = synth;
    w.SpeechSynthesisUtterance = FakeUtterance;
    try {
      expect(playRexaHello(1_000_000)).toBe(true);
      expect(spoken).toHaveLength(1);
      expect(spoken[0].voice?.name).toBe('Samantha');
      expect(spoken[0].text).toMatch(/rider|Rexa/i);
      expect(spoken[0].pitch).toBeGreaterThan(1);
      expect(playRexaHello(1_010_000)).toBe(false);
      expect(playRexaHello(1_021_000)).toBe(true);
      expect(spoken[1].text).not.toBe(spoken[0].text); // a different line next time
    } finally {
      delete w.speechSynthesis;
      delete w.SpeechSynthesisUtterance;
    }
  });
});

describe('safeMore', () => {
  it('only ever links into our own search page', () => {
    expect(safeMore({ href: '/products/search?q=hilux', total: 12 })).toEqual({ href: '/products/search?q=hilux', total: 12 });
    expect(safeMore({ href: '/products/search?q=hilux', total: -1 })).toEqual({ href: '/products/search?q=hilux', total: null });
    expect(safeMore({ href: 'https://evil.example/products/search?q=x', total: 3 })).toBeNull();
    expect(safeMore({ href: '//evil.example', total: 3 })).toBeNull();
    expect(safeMore(undefined)).toBeNull();
  });
});

describe('moodAfterReply', () => {
  it('sorry stays sorry, products found = excited, otherwise a mix of good vibes', () => {
    expect(moodAfterReply({ sorry: true, cards: 3, id: 2 })).toBe('sorry');
    expect(moodAfterReply({ sorry: false, cards: 2, id: 2 })).toBe('wow');
    const seen = new Set([0, 1, 2, 3, 4].map((id) => moodAfterReply({ sorry: false, cards: 0, id })));
    expect(seen.size).toBe(5);
    expect(seen.has('sorry')).toBe(false);
  });
});

describe('Rexa looks', () => {
  it('has a Santa face for every mood, and the regular look covers every mood too', () => {
    for (const mood of Object.keys(MOOD_IMAGE) as (keyof typeof MOOD_IMAGE)[]) {
      expect(moodImage(mood, 'christmas')).toMatch(/^\/images\/rexa\/xmas\/[a-z-]+\.webp$/);
      expect(moodImage(mood)).toBe(MOOD_IMAGE[mood]);
    }
    expect(Object.keys(XMAS_MOOD_IMAGE)).toHaveLength(13);
  });

  it('a full spin starts and ends facing front, and shows both sides', () => {
    expect(XMAS_SPIN[0]).toEqual(XMAS_SPIN.at(-1));
    expect(XMAS_SPIN.some((f) => f.src.endsWith('back.webp'))).toBe(true);
    expect(XMAS_SPIN.some((f) => f.flip)).toBe(true);
  });

  it('her Christmas words never name a price, an offer or a discount', () => {
    const x = wordsFor('christmas');
    const all = [x.tagline, x.greeting(), x.greeting('Anu'), x.intro(true), x.intro(false), x.placeholder, ...x.starters].join(' ');
    expect(all).not.toMatch(/₹|rs\.?\s?\d|%|\boffer|discount|sale|free|deal|coupon/i);
    expect(wordsFor('regular')).toBe(REXA);
  });
});

const theme = (offsetStart: number, offsetEnd: number, themeKey = 'christmas') => ({
  themeKey,
  startsAt: new Date(Date.now() + offsetStart).toISOString(),
  endsAt: new Date(Date.now() + offsetEnd).toISOString(),
  live: true,
});
const DAY = 24 * 3600 * 1000;

describe('Santa Rexa follows the Christmas theme dates', () => {
  async function openWith(t: ReturnType<typeof theme> | null) {
    render(
      <FestivalThemeProvider theme={t} initialLive={!!t}>
        <RexaChat />
      </FestivalThemeProvider>,
    );
    act(() => { window.dispatchEvent(new Event(OPEN_HELP_BOT_EVENT)); });
    return screen.findByTestId('rexa-panel');
  }

  it('wears the Santa hat, dances and talks Christmas while the theme is live', async () => {
    serve('');
    await openWith(theme(-DAY, DAY));
    expect(screen.getByTestId('rexa-mood').querySelector('img')!.getAttribute('src')).toMatch(/\/xmas\//);
    // First open in the tab: the waving intro, then (tap to skip) the dancer.
    fireEvent.click(screen.getByTestId('rexa-intro'));
    expect(screen.getByTestId('rexa-dancer')).toHaveAttribute('data-look', 'christmas');
    expect(screen.getByText(/Ho ho ho, rider/)).toBeInTheDocument();
    expect(screen.getByText('Sleigh my Hilux 🎄🔥')).toBeInTheDocument();
  });

  it('is back in her regular jacket once the end date has passed', async () => {
    serve('');
    await openWith(theme(-2 * DAY, -1000));
    await waitFor(() => expect(screen.getByTestId('rexa-mood').querySelector('img')!.getAttribute('src')).toBe('/images/rexa/wink.webp'));
    expect(screen.queryByTestId('rexa-dancer')).not.toBeInTheDocument();
    expect(screen.getByText('Yo rider, I’m Rexa 😎')).toBeInTheDocument();
  });

  it('another festival (Diwali) keeps her regular look', async () => {
    serve('');
    await openWith(theme(-DAY, DAY, 'diwali'));
    expect(screen.getByTestId('rexa-mood').querySelector('img')!.getAttribute('src')).not.toMatch(/xmas/);
  });

  it('the phone chat button wears the Santa face too', () => {
    act(() => setRexaAvailability('on'));
    render(<FestivalThemeProvider theme={theme(-DAY, DAY)} initialLive><ContactFab /></FestivalThemeProvider>);
    expect(screen.getByTestId('contact-fab-chat').querySelector('img')).toHaveAttribute('src', '/images/rexa/xmas/cool.webp');
  });
});

describe('Rexa Christmas intro', () => {
  afterEach(() => { jest.useRealTimers(); });
  const live = () => theme(-DAY, DAY);
  function openWith(t: ReturnType<typeof theme>) {
    const utils = render(<FestivalThemeProvider theme={t} initialLive><RexaChat /></FestivalThemeProvider>);
    act(() => { window.dispatchEvent(new Event(OPEN_HELP_BOT_EVENT)); });
    return utils;
  }

  it('plays the clear-background wave once, then hands over to the dancer', () => {
    jest.useFakeTimers();
    window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia;
    serve('');
    openWith(live());
    const intro = screen.getByTestId('rexa-intro');
    expect(intro.querySelector('img')).toHaveAttribute('src', REXA_INTRO_SRC);
    expect(screen.queryByTestId('rexa-dancer')).not.toBeInTheDocument();
    act(() => { jest.advanceTimersByTime(REXA_INTRO_MS); });
    expect(screen.queryByTestId('rexa-intro')).not.toBeInTheDocument();
    expect(screen.getByTestId('rexa-dancer')).toBeInTheDocument();
    expect(shouldPlayIntro()).toBe(false); // remembered for the tab
  });

  it('does not play again in the same tab', () => {
    window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia;
    window.sessionStorage.setItem('rexa:intro-seen', '1');
    serve('');
    openWith(live());
    expect(screen.queryByTestId('rexa-intro')).not.toBeInTheDocument();
    expect(screen.getByTestId('rexa-dancer')).toBeInTheDocument();
  });

  it('never plays for reduced motion, or outside Christmas', () => {
    window.matchMedia = (() => ({ matches: true })) as unknown as typeof window.matchMedia;
    expect(shouldPlayIntro()).toBe(false);
    window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia;
    serve('');
    openWith(theme(-DAY, DAY, 'diwali'));
    expect(screen.queryByTestId('rexa-intro')).not.toBeInTheDocument();
  });
});

describe('RexaDancer', () => {
  afterEach(() => { jest.useRealTimers(); });

  it('spins all the way round on tap and lands facing front', () => {
    jest.useFakeTimers();
    window.matchMedia = (() => ({ matches: false })) as unknown as typeof window.matchMedia;
    render(<RexaDancer look="christmas" />);
    const d = screen.getByTestId('rexa-dancer');
    fireEvent.click(d);
    expect(d).toHaveAttribute('data-spinning', 'true');
    act(() => { jest.advanceTimersByTime(SPIN_FRAME_MS * 3); });
    expect(d).toHaveAttribute('data-frame', '3');
    act(() => { jest.advanceTimersByTime(SPIN_FRAME_MS * (XMAS_SPIN.length - 3)); });
    expect(d).toHaveAttribute('data-frame', '0');
    expect(d).toHaveAttribute('data-spinning', 'false');
  });

  it('stands still for reduced motion', () => {
    jest.useFakeTimers();
    window.matchMedia = (() => ({ matches: true })) as unknown as typeof window.matchMedia;
    render(<RexaDancer look="christmas" />);
    fireEvent.click(screen.getByTestId('rexa-dancer'));
    act(() => { jest.advanceTimersByTime(10000); });
    expect(screen.getByTestId('rexa-dancer')).toHaveAttribute('data-spinning', 'false');
    expect(screen.getByTestId('rexa-dancer')).toHaveAttribute('data-frame', '0');
  });
});
