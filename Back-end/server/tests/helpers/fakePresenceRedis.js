/**
 * The few sorted-set commands services/presence/presenceStore.js uses, in memory, with
 * Redis's own semantics (XX, LT, negative ranks). tests/livePresence.test.js runs the same
 * cases against a real server when PRESENCE_TEST_REDIS_URL is set, which proves the match.
 */
export class FakePresenceRedis {
  sets = new Map();
  expiries = new Map();

  #set(key) { return this.sets.get(key) ?? new Map(); }
  #save(key, set) { if (set.size) this.sets.set(key, set); else this.sets.delete(key); }

  ops = {
    zadd: (key, ...args) => {
      const flags = [];
      while (args[0] === 'XX' || args[0] === 'LT') flags.push(args.shift());
      const [score, member] = [Number(args[0]), String(args[1])];
      const set = this.#set(key);
      const old = set.get(member);
      if (flags.includes('XX') && old === undefined) return 0;
      if (flags.includes('LT') && old !== undefined && score >= old) return 0;
      set.set(member, score);
      this.#save(key, set);
      return old === undefined ? 1 : 0;
    },
    zrem: (key, member) => {
      const set = this.#set(key);
      const had = set.delete(member);
      this.#save(key, set);
      return had ? 1 : 0;
    },
    zremrangebyscore: (key, _min, max) => {
      const set = this.#set(key);
      let n = 0;
      for (const [m, s] of set) if (s <= max) { set.delete(m); n += 1; }
      this.#save(key, set);
      return n;
    },
    zremrangebyrank: (key, start, stop) => {
      const set = this.#set(key);
      const end = stop < 0 ? set.size + stop : stop;
      const ranked = [...set].sort((a, b) => a[1] - b[1]).slice(start, end + 1);
      ranked.forEach(([m]) => set.delete(m));
      this.#save(key, set);
      return ranked.length;
    },
    pexpire: (key, ms) => { this.expiries.set(key, ms); return this.sets.has(key) ? 1 : 0; },
    zcard: (key) => this.#set(key).size,
  };

  multi() {
    const queued = [];
    const chain = { exec: async () => queued.map(([op, args]) => [null, this.ops[op](...args)]) };
    for (const op of Object.keys(this.ops)) chain[op] = (...args) => { queued.push([op, args]); return chain; };
    return chain;
  }

  async flushdb() { this.sets.clear(); this.expiries.clear(); }
  async keys() { return [...this.sets.keys()]; }
  async pttl(key) { return this.sets.has(key) ? this.expiries.get(key) ?? -1 : -2; }
  async zrange(key) { return [...this.#set(key).keys()]; }
}
