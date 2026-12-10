/**
 * SSE streams must not count as slow requests (production 2026-12-10: Team
 * Chat's /chat/stream showed up as 675 s "CRITICAL_SLOW_REQUEST" errors and
 * tripped the high_slow_request_rate alert).
 */
import express from 'express';
import request from 'supertest';
import { isLongLivedStream } from '../utils/longLivedResponse.js';

function probeApp(handler) {
  const seen = [];
  const app = express();
  app.use((req, res, next) => { res.on('finish', () => seen.push(isLongLivedStream(res))); next(); });
  app.get('/x', handler);
  return { app, seen };
}

describe('isLongLivedStream', () => {
  it('is true for a Server-Sent Events response', async () => {
    const { app, seen } = probeApp((req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      res.end('data: hi\n\n');
    });
    await request(app).get('/x');
    expect(seen).toEqual([true]);
  });

  it('matches regardless of case and charset suffix', async () => {
    const { app, seen } = probeApp((req, res) => {
      res.setHeader('Content-Type', 'Text/Event-Stream; charset=utf-8');
      res.end('data: hi\n\n');
    });
    await request(app).get('/x');
    expect(seen).toEqual([true]);
  });

  it('is false for ordinary JSON and for responses with no content type', async () => {
    const json = probeApp((req, res) => res.json({ ok: true }));
    await request(json.app).get('/x');
    const empty = probeApp((req, res) => res.status(204).end());
    await request(empty.app).get('/x');
    expect([...json.seen, ...empty.seen]).toEqual([false, false]);
  });

  it('never throws on a missing or odd response object', () => {
    expect(isLongLivedStream(undefined)).toBe(false);
    expect(isLongLivedStream({})).toBe(false);
    expect(isLongLivedStream({ getHeader: () => ['text/event-stream'] })).toBe(false);
  });
});
