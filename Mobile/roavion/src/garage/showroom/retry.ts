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
