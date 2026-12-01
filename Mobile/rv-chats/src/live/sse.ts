/**
 * The live chat feed (GET /chat/stream, Server-Sent Events). React Native has
 * no EventSource and its fetch cannot stream, but XMLHttpRequest delivers the
 * body as it arrives (onprogress) — so the stream is read over XHR with the
 * app's Bearer header.
 *
 * `SseParser` is pure (tests/sse.test.ts): feed it the growing response text,
 * get back each complete `data:` event once.
 */
export class SseParser {
  private seen = 0;
  private buffer = '';

  /** `full` is the WHOLE response text so far (XHR gives the total, not the new part). */
  push(full: string): unknown[] {
    if (full.length < this.seen) {
      // A new response (reconnect): start over.
      this.seen = 0;
      this.buffer = '';
    }
    this.buffer += full.slice(this.seen);
    this.seen = full.length;
    const out: unknown[] = [];
    let cut = this.buffer.indexOf('\n\n');
    while (cut !== -1) {
      const block = this.buffer.slice(0, cut);
      this.buffer = this.buffer.slice(cut + 2);
      const data = block
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).replace(/^ /, ''))
        .join('\n');
      if (data) {
        try {
          out.push(JSON.parse(data));
        } catch {
          /* a malformed event is skipped, never fatal */
        }
      }
      cut = this.buffer.indexOf('\n\n');
    }
    return out;
  }
}

/** Wait before reconnect attempt n (1, 2, 4 … 30 s, with jitter so phones don't reconnect in step). */
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(30_000, 1000 * 2 ** Math.max(0, attempt));
  return Math.round(base * (0.75 + random() * 0.5));
}

export type StreamHandle = { close: () => void };

/**
 * XHR keeps the whole response in memory, and the stream never ends by itself,
 * so after this much text the stream is closed and reopened (status 200 →
 * the caller reconnects at once). Heartbeats alone take days to reach it.
 */
export const RECYCLE_AT_CHARS = 512 * 1024;

/**
 * Open the stream once. `onEvent` gets each parsed event; `onEnd` fires once
 * when it closes for any reason (status = HTTP status, 0 = network) — the
 * caller decides whether and when to reconnect.
 */
export function openStream(
  url: string,
  headers: Record<string, string>,
  onEvent: (e: unknown) => void,
  onEnd: (status: number) => void,
): StreamHandle {
  const xhr = new XMLHttpRequest();
  const parser = new SseParser();
  let ended = false;
  const end = (status: number) => {
    if (ended) return;
    ended = true;
    onEnd(status);
  };
  xhr.open('GET', url);
  // Only headers the API's CORS list allows (a browser preview would block anything else).
  for (const [k, v] of Object.entries({ ...headers, Accept: 'text/event-stream' })) xhr.setRequestHeader(k, v);
  xhr.onprogress = () => {
    if (xhr.status && xhr.status !== 200) return;
    const text = xhr.responseText || '';
    for (const e of parser.push(text)) onEvent(e);
    if (text.length > RECYCLE_AT_CHARS) {
      end(200);
      xhr.abort();
    }
  };
  xhr.onreadystatechange = () => {
    if (xhr.readyState === 4) end(xhr.status);
  };
  xhr.onerror = () => end(0);
  xhr.send();
  return {
    close: () => {
      ended = true;
      xhr.abort();
    },
  };
}
