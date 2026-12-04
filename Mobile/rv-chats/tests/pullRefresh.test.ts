/** Regression: the pull-to-refresh spinner showed on every background refetch (isRefetching). */
import { makePull } from '../src/ui/usePullRefresh';

describe('pull to refresh', () => {
  test('spins from the pull until the refetch finishes, with one haptic tap', async () => {
    const states: boolean[] = [];
    const haptic = jest.fn();
    let done!: () => void;
    const refetch = jest.fn(() => new Promise<void>((r) => { done = r; }));
    const pull = makePull(refetch, (on) => states.push(on), haptic);
    const p = pull();
    await Promise.resolve();
    expect(states).toEqual([true]);
    expect(haptic).toHaveBeenCalledTimes(1);
    done();
    await p;
    expect(states).toEqual([true, false]);
  });

  test('a second pull while the first is running does not refetch twice', async () => {
    const refetch = jest.fn(() => Promise.resolve());
    const pull = makePull(refetch, () => {}, () => {});
    await Promise.all([pull(), pull()]);
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  test('a failed refetch still stops the spinner (the screen shows the error)', async () => {
    const states: boolean[] = [];
    const pull = makePull(() => Promise.reject(new Error('offline')), (on) => states.push(on), () => {});
    await expect(pull()).resolves.toBeUndefined();
    expect(states).toEqual([true, false]);
  });

  test('nothing spins unless pulled — background refetches never call it', () => {
    const states: boolean[] = [];
    makePull(() => Promise.resolve(), (on) => states.push(on), () => {});
    expect(states).toEqual([]);
  });
});
