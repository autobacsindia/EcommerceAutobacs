/**
 * Is this response a long-lived stream (Server-Sent Events)?
 *
 * A stream's "duration" is how long the viewer kept the page open, not how long
 * the server took to answer. Team Chat holds `/chat/stream` open for ~10 minutes,
 * so request timing counted it as a 675-second "critical slow request": a Sentry
 * error per disconnect, and enough of them to trip the `high_slow_request_rate`
 * alert (production, 2026-12-10). Timing/slow-request checks skip these.
 *
 * @param {import('http').ServerResponse} res
 * @returns {boolean}
 */
export function isLongLivedStream(res) {
  const type = res?.getHeader?.('content-type');
  return typeof type === 'string' && type.toLowerCase().startsWith('text/event-stream');
}

export default isLongLivedStream;
