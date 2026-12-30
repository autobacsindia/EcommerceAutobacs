import { QueryClient, QueryObserver, onlineManager } from '@tanstack/react-query';
import { ApiError } from '../src/api/http';
import { createSendOnce, mayHaveSaved, readRecords, sendText } from '../src/orders/sendOnce';

const lost = () => new ApiError('No internet connection.', 0);

describe('sending a money action once', () => {
  test('a second press while the first is going does nothing', async () => {
    const s = createSendOnce();
    let finish!: (v: string) => void;
    const run = jest.fn(() => new Promise<string>((r) => { finish = r; }));
    const first = s.send(run, async () => {});
    expect(await s.send(run, async () => {})).toEqual({ kind: 'busy' });
    finish('ok');
    expect(await first).toEqual({ kind: 'done', value: 'ok' });
    expect(run).toHaveBeenCalledTimes(1);
  });

  test('refused: the record is read again and the server’s words are shown', async () => {
    const s = createSendOnce();
    const read = jest.fn(async () => {});
    const r = await s.send(() => Promise.reject(new ApiError('This refund was already recorded.', 409)), read);
    expect(r.kind).toBe('refused');
    expect(read).toHaveBeenCalledTimes(1);
    expect(sendText(r)).toBe('This refund was already recorded.');
    expect(s.mustRead()).toBe(false);
  });

  test('refused stays pressable even when the re-read fails', async () => {
    const s = createSendOnce();
    expect((await s.send(() => Promise.reject(new ApiError('No.', 400)), () => Promise.reject(lost()))).kind).toBe('refused');
    expect(s.mustRead()).toBe(false);
  });

  test('connection lost: nothing is sent again until the record has been read', async () => {
    const s = createSendOnce();
    const run = jest.fn<Promise<string>, []>().mockRejectedValueOnce(lost()).mockResolvedValue('ok');
    const read = jest.fn<Promise<void>, []>().mockRejectedValueOnce(lost()).mockRejectedValueOnce(lost()).mockResolvedValue(undefined);
    const r1 = await s.send(run, read);
    expect(r1).toMatchObject({ kind: 'unsure', read: false });
    expect(sendText(r1)).toContain('It may have been saved');
    expect((await s.send(run, read)).kind).toBe('unread');
    expect(run).toHaveBeenCalledTimes(1);
    expect((await s.send(run, read)).kind).toBe('read');
    expect(run).toHaveBeenCalledTimes(1);
    expect(await s.send(run, read)).toEqual({ kind: 'done', value: 'ok' });
  });

  test('which errors may hide a save', () => {
    expect([0, 408, 500, 502, 504].map((n) => mayHaveSaved(new ApiError('x', n)))).toEqual([true, true, true, true, true]);
    expect([400, 403, 404, 409, 422, 429].some((n) => mayHaveSaved(new ApiError('x', n)))).toBe(false);
    expect(mayHaveSaved(new Error('odd'))).toBe(true);
  });
});

describe('reading the record again', () => {
  const setup = (fn: () => Promise<unknown>) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: 0, gcTime: Infinity } } });
    const stop = new QueryObserver(qc, { queryKey: ['order', 'o1', 'work'], queryFn: fn, initialData: 'old', staleTime: Infinity }).subscribe(() => {});
    return { qc, stop };
  };
  afterEach(() => onlineManager.setOnline(true));

  test('works when the server answers', async () => {
    const { qc, stop } = setup(async () => 'new');
    await readRecords(qc, [['order', 'o1', 'work']]);
    expect(qc.getQueryData(['order', 'o1', 'work'])).toBe('new');
    stop();
  });

  test('fails when the server does not, when paused offline, and when nothing is open', async () => {
    const bad = setup(() => Promise.reject(lost()));
    await expect(readRecords(bad.qc, [['order', 'o1', 'work']])).rejects.toThrow();
    await expect(readRecords(bad.qc, [['order', 'other']])).rejects.toThrow('Open the order again');
    bad.stop();
    onlineManager.setOnline(false);
    const paused = setup(async () => 'new');
    await expect(readRecords(paused.qc, [['order', 'o1', 'work']])).rejects.toThrow('No internet');
    paused.stop();
  });
});
