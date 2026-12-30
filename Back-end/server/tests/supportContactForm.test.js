/**
 * The website contact form (POST /support/tickets). Our reply goes to the address typed
 * there, so a mistyped one must be refused, not answered with "we've emailed you".
 */
import express from 'express';
import request from 'supertest';
import { jest } from '@jest/globals';

const add = jest.fn();
jest.unstable_mockModule('../queue/queues.js', () => ({ getNotificationsQueue: () => ({ add }) }));
jest.unstable_mockModule('../middleware/rate-limit/ecommerceLimiters.js', () => ({
  supportSubmitRateLimit: (_req, _res, next) => next(),
}));
const createTicket = jest.fn();
const addMessage = jest.fn();
jest.unstable_mockModule('../services/ticketService.js', () => ({ default: { createTicket, addMessage } }));

const { default: router } = await import('../routes/support.js');
const app = express();
app.use(express.json());
app.use('/support', router);
app.use((err, _req, res, _next) => res.status(err.statusCode || 500).json({ message: err.message }));

const send = (body) => request(app).post('/support/tickets').send({
  name: 'Test Person', email: 'test@example.com', subject: 'Fitment', message: 'Does it fit?', orderId: null, ...body,
});

// jest.config resets mocks between tests, so their replies are set here.
beforeEach(() => {
  jest.clearAllMocks();
  createTicket.mockResolvedValue({ _id: 't1', reference: 'ABI-1' });
});

it.each(['test@gmail', 'test', 'a b@example.com', '@example.com'])('refuses the address %s and stores nothing', async (email) => {
  const res = await send({ email });
  expect(res.status).toBe(400);
  expect(res.body.message).toMatch(/valid email/i);
  expect(createTicket).not.toHaveBeenCalled();
  expect(add).not.toHaveBeenCalled();
});

it.each([[{ email: '' }, /email address is required/i], [{ message: '   ' }, /message is required/i]])('explains what is missing', async (body, words) => {
  const res = await send(body);
  expect(res.status).toBe(400);
  expect(res.body.message).toMatch(words);
  expect(createTicket).not.toHaveBeenCalled();
});

it('opens one ticket for exactly the fields the website sends, spaces around the email forgiven', async () => {
  const res = await send({ email: ' test@example.com ' });
  expect(res.status).toBe(201);
  expect(res.body.data.reference).toBe('ABI-1');
  expect(createTicket).toHaveBeenCalledTimes(1);
  expect(createTicket.mock.calls[0][0].requester.email).toBe('test@example.com');
  expect(add).toHaveBeenCalledTimes(1);
});
