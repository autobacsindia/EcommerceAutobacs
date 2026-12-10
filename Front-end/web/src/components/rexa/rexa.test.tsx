import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import RexaChat, { historyFrom, STARTERS, CHAT_STORAGE_KEY, type Turn } from './RexaChat';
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
  it('opens on the shared help event with Rexa winking hello and the starter questions', async () => {
    serve('');
    await openPanel();
    expect(screen.getByTestId('rexa-mood')).toHaveAttribute('data-mood', 'greeting');
    for (const s of STARTERS) expect(screen.getByRole('button', { name: new RegExp(s.replace('?', '\\?')) })).toBeInTheDocument();
  });

  it('streams the answer, shows server-built product cards with their price, and ends happy', async () => {
    serve(
      ev('status', { phase: 'thinking' })
      + ev('status', { phase: 'looking', tool: 'what_fits_my_car' })
      + ev('delta', { text: 'For your **Thar**, ' })
      + ev('delta', { text: 'these mats fit.' })
      + ev('cards', { products: [{ id: 'p1', name: 'Thar 7D Floor Mats', brand: 'Autobacs', price: 4499, mrp: 5999, stock: 'in', href: '/products/thar-mats', image: null }] })
      + ev('done', { mood: 'happy' }),
    );
    await openPanel();
    fireEvent.click(screen.getByRole('button', { name: /What fits my Mahindra Thar/ }));
    expect(await screen.findByText('these mats fit.', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('Thar', { selector: 'strong' })).toBeInTheDocument();
    const card = await screen.findByTestId('rexa-card');
    expect(card).toHaveAttribute('href', '/products/thar-mats');
    expect(card).toHaveTextContent('₹4,499');
    expect(card).toHaveTextContent('₹5,999');
    expect(card).toHaveTextContent('25% off');
    expect(card).toHaveTextContent('In stock');
    await waitFor(() => expect(screen.getByTestId('rexa-mood')).toHaveAttribute('data-mood', 'happy'));
    // The question went with the CSRF header, and no history on the first turn.
    const [, init] = fetchMock.mock.calls.find(([u]) => String(u).includes('/rexa/chat/stream'))!;
    expect(init.headers['X-XSRF-TOKEN']).toBe('t');
    expect(JSON.parse(init.body)).toEqual({ message: 'What fits my Mahindra Thar?', history: [] });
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
    expect(team[0]).toHaveAttribute('href', expect.stringContaining('https://wa.me/919895257905'));
    await waitFor(() => expect(screen.getByTestId('rexa-mood')).toHaveAttribute('data-mood', 'sorry'));
  });

  it('a guest asking for an order gets a Sign in link back to this page', async () => {
    pathname = '/products/thar-mats';
    serve(ev('delta', { text: 'Please sign in.' }) + ev('actions', { team: false, signIn: true }) + ev('done', { mood: 'happy' }));
    await openPanel();
    fireEvent.click(screen.getByRole('button', { name: /Where is my order/ }));
    expect(await screen.findByRole('link', { name: /Sign in/ })).toHaveAttribute('href', '/login?redirect=%2Fproducts%2Fthar-mats');
  });

  it('an error (limit, off) is shown kindly, never thrown', async () => {
    serve(ev('error', { code: 'limit', message: 'You have asked a lot today!' }) + ev('actions', { team: true, signIn: false }));
    await openPanel();
    fireEvent.click(screen.getByRole('button', { name: /How do returns work/ }));
    expect(await screen.findByText('You have asked a lot today!')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('rexa-mood')).toHaveAttribute('data-mood', 'oh'));
  });

  it('keeps the chat for the tab and sends only plain earlier text back', async () => {
    serve(ev('delta', { text: 'Sure.' }) + ev('done', { mood: 'happy' }));
    await openPanel();
    fireEvent.click(screen.getByRole('button', { name: /How do returns work/ }));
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
