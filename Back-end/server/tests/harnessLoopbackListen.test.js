/**
 * The shared harness binds supertest's server to 127.0.0.1 (tests/helpers/loopbackListen.js).
 * Without it, on macOS, a request meant for the app under test is sometimes answered
 * by another program on the same port: a random 404 on login, or "socket hang up".
 */
import http from 'node:http';
import express from 'express';
import request from 'supertest';
import { installLoopbackListen, LOOPBACK } from './helpers/loopbackListen.js';

const closed = (server) => new Promise((resolve) => server.close(resolve));
const listening = (server) => new Promise((resolve) => (server.listening ? resolve() : server.once('listening', resolve)));

const app = express();
app.get('/who', (req, res) => res.json({ serverAddress: req.socket.localAddress, family: req.socket.address().family }));

describe('test harness: port-0 listens bind 127.0.0.1', () => {
  it('is installed by setupEnv.js, and installing again changes nothing', () => {
    const before = http.Server.prototype._listen2;
    expect(installLoopbackListen()).toBe(false);
    expect(http.Server.prototype._listen2).toBe(before);
  });

  it('listen(0) — the call supertest makes — binds loopback, not every interface', async () => {
    const server = http.createServer(app).listen(0);
    // Read on the very next line, with no await: this is what supertest does.
    expect(server.address()).toMatchObject({ address: LOOPBACK, family: 'IPv4' });
    await listening(server);
    expect(server.address().port).toBeGreaterThan(0);
    await closed(server);
  });

  it('listen(0, callback) keeps its callback', async () => {
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    expect(server.address().address).toBe(LOOPBACK);
    await closed(server);
  });

  it('express app.listen(0) binds loopback too', async () => {
    const server = app.listen(0);
    await listening(server);
    expect(server.address().address).toBe(LOOPBACK);
    await closed(server);
  });

  it('a supertest request and a supertest agent reach the app on 127.0.0.1', async () => {
    const res = await request(app).get('/who');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ serverAddress: LOOPBACK, family: 'IPv4' });
    const viaAgent = await request.agent(app).get('/who');
    expect(viaAgent.body.serverAddress).toBe(LOOPBACK);
  });

  it('a caller that names a host, or an options object, gets exactly what it asked for', async () => {
    const wildcard = http.createServer(app).listen(0, '0.0.0.0');
    await listening(wildcard);
    expect(wildcard.address().address).toBe('0.0.0.0');
    await closed(wildcard);

    const viaOptions = http.createServer(app).listen({ port: 0, host: '0.0.0.0' });
    await listening(viaOptions);
    expect(viaOptions.address().address).toBe('0.0.0.0');
    await closed(viaOptions);
  });

  it('a real port number is not redirected', async () => {
    const probe = http.createServer(app).listen(0);
    await listening(probe);
    const { port } = probe.address();
    await closed(probe);

    const fixed = http.createServer(app).listen(port);
    await listening(fixed);
    expect(fixed.address().port).toBe(port);
    expect(fixed.address().address).not.toBe(LOOPBACK); // wildcard, as asked
    await closed(fixed);
  });
});
