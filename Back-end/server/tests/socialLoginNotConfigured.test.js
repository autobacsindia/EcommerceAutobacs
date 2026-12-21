/**
 * A social sign-in this server has no app for: the visitor goes back to the login
 * page. It used to answer raw JSON, which is what a customer pressing "Facebook"
 * on the live site saw (audit 2026-12-21).
 */
import request from 'supertest';
import { app, cronService, adaptiveThrottlingService } from '../app.js';

const KEYS = ['FACEBOOK_CLIENT_ID', 'GOOGLE_CLIENT_ID', 'FRONTEND_URL'];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));

afterAll(() => {
  for (const k of KEYS) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
  cronService?.shutdown?.();
  adaptiveThrottlingService?.shutdown?.();
});

it.each(['facebook', 'google'])('%s without a client ID returns to the login page', async (provider) => {
  delete process.env.FACEBOOK_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_ID;
  process.env.FRONTEND_URL = 'https://shop.test';
  const res = await request(app).get(`/api/v1/auth/${provider}`);
  expect(res.status).toBe(302);
  expect(res.headers.location).toBe('https://shop.test/login?error=social_unavailable');
});
