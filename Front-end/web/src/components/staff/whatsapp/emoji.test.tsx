/**
 * The emoji button in the WhatsApp reply box: the emoji goes where the caret was,
 * replaces a selection, and nothing is sent by picking one.
 */
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import apiClient from '@/lib/api-client';
import ReplyBox from './ReplyBox';
import { insertEmoji, type ChatDetail } from './chatTypes';

jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
const post = apiClient.post as jest.Mock;

const chat: ChatDetail = {
  phone: '+919876543210', name: 'Ravi', paused: false, needsHuman: false, handoff: null, lastMessageAt: '2026-12-15T06:00:00Z',
  reply: { allowed: true, windowOpen: true, windowClosesAt: null, optedOut: false },
  customerLanguage: null, messages: [],
} as unknown as ChatDetail;

const renderBox = () => render(
  <QueryClientProvider client={new QueryClient()}><ReplyBox phone={chat.phone} chat={chat} /></QueryClientProvider>,
);

describe('insertEmoji', () => {
  it('at the caret, over a selection, and clamped to the text', () => {
    expect(insertEmoji('Hello there', 5, 5, '👍')).toEqual({ text: 'Hello👍 there', start: 7, end: 7 });
    expect(insertEmoji('Hello there', 6, 11, '🙏')).toEqual({ text: 'Hello 🙏', start: 8, end: 8 });
    expect(insertEmoji('Hi', 99, 99, '✅')).toEqual({ text: 'Hi✅', start: 3, end: 3 });
  });
});

describe('ReplyBox emoji button', () => {
  beforeEach(() => post.mockReset());

  it('puts the emoji where the caret was and sends nothing', () => {
    renderBox();
    const box = screen.getByLabelText('Your reply') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'Thank you sir' } });
    box.setSelectionRange(9, 9);
    fireEvent.blur(box);
    fireEvent.click(screen.getByRole('button', { name: 'Add an emoji' }));
    fireEvent.click(screen.getAllByRole('button', { name: '🙏' })[0]);
    expect(box.value).toBe('Thank you🙏 sir');
    expect(screen.queryByRole('dialog', { name: 'Choose an emoji' })).not.toBeInTheDocument();
    expect(post).not.toHaveBeenCalled();
  });

  it('with no caret yet, adds at the end', () => {
    renderBox();
    const box = screen.getByLabelText('Your reply') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'Done' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add an emoji' }));
    fireEvent.click(screen.getAllByRole('button', { name: '✅' })[0]);
    expect(box.value).toBe('Done✅');
  });
});
