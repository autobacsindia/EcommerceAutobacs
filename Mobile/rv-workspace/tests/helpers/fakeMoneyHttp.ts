import type { Http } from '../../src/api/http';
import { createOrderMoneyApi } from '../../src/api/orderMoney';

/** Records every call and answers with `reply`. */
export function fakeHttp(reply: unknown = {}) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  const on = (method: string) => async (path: string, body?: unknown) => { calls.push({ method, path, body }); return reply; };
  const http = { get: on('GET'), post: on('POST'), put: on('PUT'), del: on('DELETE'), upload: on('UPLOAD') } as unknown as Http;
  return { calls, api: createOrderMoneyApi({ http, isWeb: true }) };
}
