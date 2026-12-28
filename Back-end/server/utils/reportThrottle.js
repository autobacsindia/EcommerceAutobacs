/**
 * Lets one report per key through in each window. Used for alerts that would
 * otherwise repeat on every request. Memory is bounded: the oldest key goes
 * first once `maxKeys` is reached.
 */
export function createReportThrottle({ windowMs, maxKeys = 500, now = Date.now }) {
  const lastSent = new Map();

  return function shouldReport(key) {
    const at = now();
    const previous = lastSent.get(key);
    if (previous !== undefined && at - previous < windowMs) return false;

    lastSent.delete(key); // re-insert so Map order stays oldest-first
    if (lastSent.size >= maxKeys) lastSent.delete(lastSent.keys().next().value);
    lastSent.set(key, at);
    return true;
  };
}
