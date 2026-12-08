/**
 * Test harness: a port-0 listen with no host binds 127.0.0.1, not every interface.
 *
 * supertest starts the app with `app.listen(0)` and then sends its requests to
 * `http://127.0.0.1:<port>`. `listen(0)` binds the wildcard address (`::`), and macOS
 * will hand a wildcard bind a port that ANOTHER program already holds on 127.0.0.1.
 * The request to 127.0.0.1 then goes to the more specific listener — the other
 * program — and never reaches the app under test.
 *
 * Measured on the dev Mac (2026-12-08, 15 such listeners): 18 of 20,000 wildcard
 * binds collided and every one of those requests was answered by the other program —
 * `404 text/plain "not found"` from the Claude desktop app, `socket hang up` from the
 * tests' own in-memory mongod. A route test makes hundreds of requests, so a file like
 * paymentRequests failed about half its solo runs, on a different test each time.
 * The same 20,000 binds on 127.0.0.1 collided 0 times: the kernel never gives out a
 * port that is already taken on the address being bound.
 *
 * So the bind is fixed, once, here. No retry: a retry would hide real failures. Only
 * the exact call supertest makes is changed — a caller that names a host, a real port,
 * a socket path or an options object gets what it asked for.
 *
 * Why `_listen2` and not `listen(0, '127.0.0.1')`: supertest reads
 * `server.address().port` on the line after `listen(0)`. A listen with a host goes
 * through `dns.lookup`, which answers on a later tick even for an IP literal, so the
 * address is still null there and every request would throw. `_listen2` is the step
 * Node runs once the address is known; handing it the loopback address keeps the bind
 * synchronous. It is an old underscore hook rather than documented API, so
 * tests/harnessLoopbackListen.test.js fails loudly if a Node release ever drops it.
 */
import http from 'node:http';

const PATCHED = Symbol.for('autobacs.tests.loopbackListen');
export const LOOPBACK = '127.0.0.1';

export function installLoopbackListen(ServerClass = http.Server) {
  const proto = ServerClass.prototype;
  if (proto[PATCHED]) return false;
  const bind = proto._listen2;
  // Node dropped the hook: leave binding alone (the harness test reports it).
  if (typeof bind !== 'function') return false;
  // (address, port, addressType, backlog, fd, flags). No host given arrives here as
  // address null + addressType 4, which Node then binds to `::` (or 0.0.0.0).
  proto._listen2 = function bindLoopbackWhenUnaddressed(address, port, addressType, ...rest) {
    const unaddressed = address == null && port === 0 && addressType === 4;
    return bind.call(this, unaddressed ? LOOPBACK : address, port, addressType, ...rest);
  };
  Object.defineProperty(proto, PATCHED, { value: true });
  return true;
}
