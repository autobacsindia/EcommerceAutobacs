/**
 * Run `task` again after each delay (ms) while it fails, then give up with its
 * last error. Used for reading the car model: one dropped download (a busy dev
 * server, a Wi-Fi blip) must not leave the customer with the drawn sample car.
 *
 * Pure: runs under `node --test`.
 */
export async function withRetry<T>(task: () => Promise<T>, delays: readonly number[], wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    try {
      return await task();
    } catch (err) {
      lastError = err;
      if (attempt < delays.length) await wait(delays[attempt]);
    }
  }
  throw lastError;
}

/** The parts of an expo-asset Asset that readFreshly uses (a plain object in tests). */
export type DownloadableAsset = {
  downloaded: boolean;
  localUri: string | null;
  downloadAsync(): Promise<unknown>;
};

/**
 * Download `asset` (if needed) and read it, trying again after each delay. If
 * the read fails, the asset is marked not downloaded first: expo-asset otherwise
 * keeps answering from its memory of a cached copy that the phone has since
 * deleted (seen: ENOENT on the cached .glb), and every retry would fail the same way.
 */
export async function readFreshly<T>(asset: DownloadableAsset, read: (uri: string) => Promise<T>, delays: readonly number[], wait?: (ms: number) => Promise<void>): Promise<T> {
  return withRetry(async () => {
    await asset.downloadAsync();
    if (!asset.localUri) throw new Error('model file not available on this phone');
    try {
      return await read(asset.localUri);
    } catch (err) {
      asset.downloaded = false;
      throw err;
    }
  }, delays, wait);
}
