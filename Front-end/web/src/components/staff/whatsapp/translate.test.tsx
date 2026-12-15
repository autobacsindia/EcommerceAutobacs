/**
 * The chat translator in the panel: "Translate" on a message shows the English under
 * it; "Translate to <language>" fills the reply box and NEVER sends.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import apiClient from '@/lib/api-client';
import MessageTranslate from './MessageTranslate';
import ReplyBox from './ReplyBox';
import { canTranslate, defaultReplyLanguage, type ChatDetail, type ChatMessage } from './chatTypes';

jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
const post = apiClient.post as jest.Mock;

const wrap = (ui: ReactNode) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
};
const msg = (over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: '65a000000000000000000001', dir: 'in', by: 'customer', text: 'எனக்கு தார் மேட் வேண்டும்', type: 'text',
  state: 'answered', note: null, tools: [], at: '2026-12-15T06:00:00Z', ...over,
});
const chat = (over: Partial<ChatDetail> = {}): ChatDetail => ({
  phone: '+919876543210', name: 'Ravi', paused: false, needsHuman: false, handoff: null, lastMessageAt: '2026-12-15T06:00:00Z',
  reply: { allowed: true, windowOpen: true, windowClosesAt: null, optedOut: false },
  customerLanguage: { code: 'ta', name: 'Tamil' }, messages: [], ...over,
});

beforeEach(() => post.mockReset());

describe('MessageTranslate', () => {
  it('shows a kept translation with no button and no call', () => {
    wrap(<MessageTranslate phone="+919876543210" m={msg({ translation: { text: 'I want Thar mats', lang: 'ta', language: 'Tamil' } })} />);
    expect(screen.getByText('I want Thar mats')).toBeInTheDocument();
    expect(screen.getByText('English (from Tamil)')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Translate/ })).not.toBeInTheDocument();
  });

  it('says "Already in English" when the server says so, and shows an error plainly', async () => {
    post.mockResolvedValueOnce({ alreadyEnglish: true });
    const { unmount } = wrap(<MessageTranslate phone="+919876543210" m={msg({ text: 'hello' })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Translate' }));
    expect(await screen.findByText('Already in English.')).toBeInTheDocument();
    unmount();

    post.mockRejectedValueOnce(Object.assign(new Error('x'), { status: 504, message: 'The translation took too long. Please try again.' }));
    wrap(<MessageTranslate phone="+919876543210" m={msg()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Translate' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });

  it('offers nothing on a photo or the Waplify-inbox placeholder', () => {
    expect(canTranslate(msg({ text: '', type: 'image' }))).toBe(false);
    expect(canTranslate(msg({ text: '[Sent from the Waplify inbox. Waplify does not share the text.]' }))).toBe(false);
    expect(canTranslate(msg())).toBe(true);
  });
});

describe('ReplyBox: Translate to the customer\'s language', () => {
  it('starts on the customer\'s language, fills the box, and does not send', async () => {
    post.mockResolvedValueOnce({ text: 'உங்களுக்கு எந்த நிறம் வேண்டும்?', language: 'Tamil', lang: 'ta' });
    wrap(<ReplyBox phone="+919876543210" chat={chat()} />);
    fireEvent.change(screen.getByLabelText('Your reply'), { target: { value: 'Which colour do you want?' } });
    fireEvent.click(screen.getByRole('button', { name: 'Translate to Tamil' }));
    await waitFor(() => expect((screen.getByLabelText('Your reply') as HTMLTextAreaElement).value).toBe('உங்களுக்கு எந்த நிறம் வேண்டும்?'));
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/staff/whatsapp-chats/%2B919876543210/translate-reply', { text: 'Which colour do you want?', language: 'ta' });
    expect(screen.getByText(/Check it, then press Send/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Back to my text/ }));
    expect((screen.getByLabelText('Your reply') as HTMLTextAreaElement).value).toBe('Which colour do you want?');
  });

  it('keeps the text when translating fails', async () => {
    post.mockRejectedValueOnce(Object.assign(new Error('x'), { status: 502 }));
    wrap(<ReplyBox phone="+919876543210" chat={chat()} />);
    fireEvent.change(screen.getByLabelText('Your reply'), { target: { value: 'Hello' } });
    fireEvent.click(screen.getByRole('button', { name: 'Translate to Tamil' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect((screen.getByLabelText('Your reply') as HTMLTextAreaElement).value).toBe('Hello');
  });

  it('a customer writing English gets no language picked in advance', () => {
    expect(defaultReplyLanguage({ code: 'en' })).toBe('');
    expect(defaultReplyLanguage(null)).toBe('');
    expect(defaultReplyLanguage({ code: 'hinglish' })).toBe('hinglish');
  });
});
