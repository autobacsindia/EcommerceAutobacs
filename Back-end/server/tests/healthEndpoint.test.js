/**
 * GET /health is public and is what Railway and Docker restart the server on:
 *   - it stays 200 in an outage (a restart cannot fix the database), but says so
 *   - it never shows memory, Node version or platform to the internet
 * GET /ready is the one that answers 503.
 */
import request from 'supertest';
import mongoose from 'mongoose';
import { app, cronService, adaptiveThrottlingService } from '../app.js';

const setDb = (state) => Object.defineProperty(mongoose.connection, 'readyState', { value: state, configurable: true });
const restoreDb = () => { delete mongoose.connection.readyState; };

describe('health endpoints', () => {
  afterEach(restoreDb);
  afterAll(() => {
    cronService?.shutdown?.();
    adaptiveThrottlingService?.shutdown?.();
  });

  it('reports only what a monitor needs', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'healthy', database: 'connected' });
    expect(Object.keys(res.body).sort()).toEqual(['database', 'redis', 'status', 'timestamp', 'uptime']);
  });

  it('says degraded when the database is down, and still answers 200', async () => {
    setDb(0);
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'degraded', database: 'disconnected' });
  });

  it('/ready answers 503 when the database is down', async () => {
    setDb(0);
    expect((await request(app).get('/ready')).status).toBe(503);
  });
});
