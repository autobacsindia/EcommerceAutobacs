/**
 * Photos in the WhatsApp chats panel (2026-12-16): paste or attach a photo and send it
 * with a caption; customers' photos show in the chat from our own API; Enter sends.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import apiClient from '@/lib/api-client';
import { postForm } from '@/lib/postForm';
import ReplyBox from './ReplyBox';
import { mediaHref, mediaKind, needsReencode, type ChatDetail } from './chatTypes';

jest.mock('@/lib/api-client', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
jest.mock('@/lib/postForm', () => ({ postForm: jest.fn() }));
const post = apiClient.post as jest.Mock;
const form = postForm as jest.Mock;

const wrap = (ui: ReactNode) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
};
const open: ChatDetail = {
  phone: '+919876543210', name: 'Ravi', paused: false, needsHuman: false, handoff: null, lastMessageAt: '2026-12-16T06:00:00Z',
  reply: { allowed: true, windowOpen: true, windowClosesAt: null, optedOut: false },
  customerLanguage: null, messages: [],
} as ChatDetail;
const jpeg = () => new File([new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3])], 'mat.jpg', { type: 'image/jpeg' });

beforeAll(() => {
  // jsdom has no object URLs.
  Object.assign(URL, { createObjectURL: jest.fn(() => 'blob:preview'), revokeObjectURL: jest.fn() });
});
beforeEach(() => { post.mockReset(); form.mockReset(); });

it('a pasted photo shows a preview, the text becomes its caption, and Send posts it once as a photo', async () => {
  form.mockResolvedValueOnce({ outcome: 'sent', chat: open });
  wrap(<ReplyBox phone={open.phone} chat={open} />);
  const box = screen.getByLabelText('Your reply');
  fireEvent.paste(box, { clipboardData: { items: [{ kind: 'file', type: 'image/jpeg', getAsFile: () => jpeg() }] } });
  expect(await screen.findByAltText('Photo to send')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Caption for the photo'), { target: { value: 'The 7D mat' } });
  fireEvent.click(screen.getByRole('button', { name: /Send on WhatsApp/ }));
  await waitFor(() => expect(form).toHaveBeenCalledTimes(1));
  const [url, body] = form.mock.calls[0];
  expect(url).toBe('/staff/whatsapp-chats/%2B919876543210/reply-photo');
  expect(body.get('caption')).toBe('The 7D mat');
  expect(body.get('photo')).toBeInstanceOf(Blob);
  expect(String(body.get('clientKey'))).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  expect(post).not.toHaveBeenCalled();
  await waitFor(() => expect(screen.queryByAltText('Photo to send')).not.toBeInTheDocument());
});

it('pasting plain text is left alone', () => {
  wrap(<ReplyBox phone={open.phone} chat={open} />);
  const box = screen.getByLabelText('Your reply');
  fireEvent.paste(box, { clipboardData: { items: [{ kind: 'string', type: 'text/plain', getAsFile: () => null }] } });
  expect(screen.queryByAltText('Photo to send')).not.toBeInTheDocument();
});

it('the Photo button attaches one; the × removes it', async () => {
  wrap(<ReplyBox phone={open.phone} chat={open} />);
  fireEvent.change(screen.getByLabelText('Choose a photo'), { target: { files: [jpeg()] } });
  expect(await screen.findByAltText('Photo to send')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Remove the photo' }));
  expect(screen.queryByAltText('Photo to send')).not.toBeInTheDocument();
});

it('a file that is not a picture is refused with a plain message', async () => {
  wrap(<ReplyBox phone={open.phone} chat={open} />);
  fireEvent.change(screen.getByLabelText('Choose a photo'), { target: { files: [new File(['%PDF'], 'a.pdf', { type: 'application/pdf' })] } });
  expect(await screen.findByRole('alert')).toHaveTextContent(/Only photos/);
});

it('Enter sends, Shift+Enter does not (like WhatsApp)', async () => {
  post.mockResolvedValue({ outcome: 'sent', chat: open });
  wrap(<ReplyBox phone={open.phone} chat={open} />);
  const box = screen.getByLabelText('Your reply');
  fireEvent.change(box, { target: { value: 'Hello' } });
  fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
  expect(post).not.toHaveBeenCalled();
  fireEvent.keyDown(box, { key: 'Enter' });
  await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
  expect(post.mock.calls[0][1]).toMatchObject({ text: 'Hello' });
});

it('no Photo button once the 24-hour window is closed', () => {
  (apiClient.get as jest.Mock).mockResolvedValue({ templates: [], reason: null });
  wrap(<ReplyBox phone={open.phone} chat={{ ...open, reply: { ...open.reply!, windowOpen: false } }} />);
  expect(screen.queryByRole('button', { name: /Photo/ })).not.toBeInTheDocument();
});

describe('helpers', () => {
  it('mediaKind: by type, or by the kind of message when the type is unknown', () => {
    expect(mediaKind({ type: 'text', media: null })).toBeNull();
    expect(mediaKind({ type: 'image', media: { mime: null } })).toBe('image');
    expect(mediaKind({ type: 'audio', media: { mime: null } })).toBe('audio');
    expect(mediaKind({ type: 'text', media: { mime: 'audio/ogg' } })).toBe('audio');
    expect(mediaKind({ type: 'document', media: { mime: 'application/pdf' } })).toBe('file');
  });
  it('needsReencode: only JPEG/PNG under 5 MB go as they are', () => {
    expect(needsReencode({ type: 'image/jpeg', size: 1000 })).toBe(false);
    expect(needsReencode({ type: 'image/png', size: 1000 })).toBe(false);
    expect(needsReencode({ type: 'image/webp', size: 1000 })).toBe(true);
    expect(needsReencode({ type: 'image/jpeg', size: 6 * 1024 * 1024 })).toBe(true);
  });
  it('mediaHref goes through our API', () => {
    expect(mediaHref('+919876543210', 'abc')).toBe('/api/v1/staff/whatsapp-chats/%2B919876543210/messages/abc/media');
  });
});
