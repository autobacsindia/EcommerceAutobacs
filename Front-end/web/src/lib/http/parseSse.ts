/**
 * Splits a Server-Sent Events buffer into complete events; returns the
 * unfinished tail to keep for the next chunk. Comment lines (": ping") are
 * skipped and a malformed event is dropped, never fatal.
 *
 * Shared by Sprocket (staff) and Rexa (storefront). Kept free of the API
 * client so the storefront chat chunk does not pull it in.
 */
export function parseSse<E extends { event: string; data: unknown }>(buffer: string): { events: E[]; rest: string } {
  const blocks = buffer.split('\n\n');
  const rest = blocks.pop() ?? '';
  const events: E[] = [];
  for (const block of blocks) {
    let name = '';
    let data = '';
    for (const line of block.split('\n')) {
      if (line.startsWith('event: ')) name = line.slice(7).trim();
      else if (line.startsWith('data: ')) data += line.slice(6);
    }
    if (!name || !data) continue;
    try {
      events.push({ event: name, data: JSON.parse(data) } as E);
    } catch {
      /* a malformed event is skipped, never fatal */
    }
  }
  return { events, rest };
}
