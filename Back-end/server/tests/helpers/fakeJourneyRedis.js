/**
 * The few commands services/journey/journeyStore.js uses, in memory. The same tests run
 * on a real server when JOURNEY_TEST_REDIS_URL is set, which proves the match.
 */
export class FakeJourneyRedis {
  data = new Map();

  #get(key, make) { if (!this.data.has(key)) this.data.set(key, make()); return this.data.get(key); }

  ops = {
    exists: (key) => (this.data.has(key) ? 1 : 0),
    expire: () => 1,
    set: (key, value) => { this.data.set(key, value); return 'OK'; },
    mget: (...keys) => keys.map((k) => this.data.get(k) ?? null),
    rpush: (key, ...items) => this.#get(key, () => []).push(...items),
    ltrim: (key, start, stop) => { this.data.set(key, this.#get(key, () => []).slice(start, stop + 1)); return 'OK'; },
    lrange: (key) => [...(this.data.get(key) ?? [])],
    hset: (key, field, value) => { this.#get(key, () => ({}))[field] = value; return 1; },
    hsetnx: (key, field, value) => { const h = this.#get(key, () => ({})); if (field in h) return 0; h[field] = value; return 1; },
    hexists: (key, field) => (field in (this.data.get(key) ?? {}) ? 1 : 0),
    hdel: (key, ...fields) => { for (const f of fields) delete (this.data.get(key) ?? {})[f]; return fields.length; },
    hgetall: (key) => ({ ...(this.data.get(key) ?? {}) }),
    zadd: (key, ...args) => {
      const onlyExisting = args[0] === 'XX' && args.shift();
      const set = this.#get(key, () => new Map());
      if (!onlyExisting || set.has(args[1])) set.set(args[1], Number(args[0]));
      return 1;
    },
    zrem: (key, member) => (this.data.get(key)?.delete(member) ? 1 : 0),
    zcard: (key) => this.data.get(key)?.size ?? 0,
    zremrangebyrank: (key, start, stop) => {
      const set = this.data.get(key) ?? new Map();
      const gone = [...set].sort((a, b) => a[1] - b[1]).slice(start, set.size + stop + 1);
      gone.forEach(([m]) => set.delete(m));
      return gone.length;
    },
    zrangebyscore: (key, _min, max, _l, offset, count) => [...(this.data.get(key) ?? [])]
      .filter(([, s]) => s <= Number(max)).sort((a, b) => a[1] - b[1]).slice(offset, offset + count).map(([m]) => m),
    del: (...keys) => keys.filter((k) => this.data.delete(k)).length,
  };

  constructor() {
    for (const op of Object.keys(this.ops)) this[op] = async (...args) => this.ops[op](...args);
  }

  multi() {
    const queued = [];
    const chain = { exec: async () => queued.map(([op, args]) => [null, this.ops[op](...args)]) };
    for (const op of Object.keys(this.ops)) chain[op] = (...args) => { queued.push([op, args]); return chain; };
    return chain;
  }

  /** The one script the store runs: FORGET. */
  async eval(_lua, _n, open, meta, events, seen, visit) {
    if ((this.data.get(meta) ?? {}).seen !== seen) return 0;
    this.ops.zrem(open, visit);
    this.ops.del(meta, events);
    return 1;
  }

  async flushdb() { this.data.clear(); }
}
