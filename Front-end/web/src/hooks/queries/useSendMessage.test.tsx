/**
 * Sending a chat message with files: the files go browser → storage, and the
 * message itself is small JSON with their keys. Before this, the files rode in
 * the request through the website's /api proxy, which refuses anything over
 * ~4.5 MB ("Request Entity Too Large FUNCTION_PAYLOAD_TOO_LARGE").
 */
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { installFakeXHR, uploadTargets, type Put } from '@/test-utils/directUploadMock';
import { useSendMessage } from './useTeamChat';

const post = jest.fn();
jest.mock('@/lib/api-client', () => ({
  __esModule: true,
  default: { post: (...a: unknown[]) => post(...a), get: jest.fn(), patch: jest.fn(), put: jest.fn(), delete: jest.fn() },
}));
const submitMultipart = jest.fn();
jest.mock('@/lib/multipartResponse', () => ({ submitMultipart: (...a: unknown[]) => submitMultipart(...a), parseApiResponse: jest.fn() }));

const MB = 1024 * 1024;
const fileOf = (name: string, type: string, size: number) => {
  const f = new File(['x'], name, { type });
  Object.defineProperty(f, 'size', { value: size });
  return f;
};
const message = { id: 'm1', channelId: 'c1', threadRoot: null, attachments: [] };
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);
const realXHR = global.XMLHttpRequest;
let puts: Put[] = [];
let putStatus = 200;
afterAll(() => { global.XMLHttpRequest = realXHR; });
beforeEach(() => {
  post.mockReset(); submitMultipart.mockReset();
  putStatus = 200;
  puts = installFakeXHR(() => putStatus);
});
const saves = () => post.mock.calls.filter(([u]) => !String(u).endsWith('/uploads'));

describe('useSendMessage with files', () => {
  it('two phone videos go straight to storage; the message carries only their keys, with its words and mentions', async () => {
    post.mockImplementation(async (url: string, body: { files: { name: string; type: string }[] }) => (
      url.endsWith('/uploads') ? uploadTargets(body) : { message }));
    const { result } = renderHook(() => useSendMessage('c1'), { wrapper });
    await act(() => result.current.mutateAsync({
      text: 'Delivered', clientId: 'client-0001', mentions: ['u2'],
      files: [fileOf('Left.mp4', 'video/mp4', Math.round(2.3 * MB)), fileOf('Right.mp4', 'video/mp4', Math.round(3.2 * MB))],
    }));
    expect(post.mock.calls[0]).toEqual(['/chat/channels/c1/uploads', { files: [
      { name: 'Left.mp4', type: 'video/mp4', size: Math.round(2.3 * MB) },
      { name: 'Right.mp4', type: 'video/mp4', size: Math.round(3.2 * MB) },
    ] }]);
    expect(puts.map((p) => [p.url, p.type])).toEqual([['https://r2.test/put/k0', 'video/mp4'], ['https://r2.test/put/k1', 'video/mp4']]);
    expect(saves()).toEqual([['/chat/channels/c1/messages', {
      text: 'Delivered', clientId: 'client-0001', mentions: ['u2'], uploads: ['k0-Left.mp4', 'k1-Right.mp4'],
    }]]);
    expect(submitMultipart).not.toHaveBeenCalled();
  });

  it('a retry after a failed send reuses the uploaded files (same clientId), so nothing uploads twice', async () => {
    let tries = 0;
    post.mockImplementation(async (url: string, body: { files: { name: string; type: string }[] }) => {
      if (url.endsWith('/uploads')) return uploadTargets(body);
      tries += 1;
      if (tries === 1) throw new Error('Network hiccup');
      return { message };
    });
    const { result } = renderHook(() => useSendMessage('c1'), { wrapper });
    const vars = { text: '', clientId: 'client-0002', files: [fileOf('a.png', 'image/png', 100)] };
    await act(async () => { await expect(result.current.mutateAsync(vars)).rejects.toThrow('Network hiccup'); });
    await act(() => result.current.mutateAsync(vars));
    expect(puts).toHaveLength(1);
    expect(saves().map(([, b]) => b.uploads)).toEqual([['k0-a.png'], ['k0-a.png']]);
  });

  it('a failed upload to storage is reported and no message is sent', async () => {
    putStatus = 403;
    post.mockImplementation(async (url: string, body: { files: { name: string; type: string }[] }) => (
      url.endsWith('/uploads') ? uploadTargets(body) : { message }));
    const { result } = renderHook(() => useSendMessage('c1'), { wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync({ text: '', clientId: 'client-0003', files: [fileOf('b.pdf', 'application/pdf', 10)] }))
        .rejects.toThrow('"b.pdf" did not upload');
    });
    await waitFor(() => expect(saves()).toHaveLength(0));
  });

  it('words alone are plain JSON with no upload step', async () => {
    post.mockResolvedValue({ message });
    const { result } = renderHook(() => useSendMessage('c1'), { wrapper });
    await act(() => result.current.mutateAsync({ text: 'hi', clientId: 'client-0004' }));
    expect(post.mock.calls).toEqual([['/chat/channels/c1/messages', { text: 'hi', clientId: 'client-0004' }]]);
  });
});
