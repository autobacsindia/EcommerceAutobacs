/**
 * Atlas Data Transfer is billed per byte; zlib wire compression cut a real prod
 * read from 5,127 KB to 558 KB. These pin the option and prove a zlib connection
 * actually round-trips against a real mongod (the in-memory one).
 */
import { jest } from '@jest/globals';
import mongoose from 'mongoose';

const { wireCompressors } = await import('../config/db.js');

describe('wireCompressors', () => {
  test('defaults to zlib', () => {
    expect(wireCompressors(undefined)).toEqual(['zlib']);
  });

  test.each(['none', 'off', 'OFF', ' '])('"%s" turns compression off', (v) => {
    expect(wireCompressors(v)).toEqual([]);
  });

  test('zstd/snappy are dropped: they need native modules and would clear the pool', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    expect(wireCompressors('zstd,snappy,zlib')).toEqual(['zlib']);
    expect(wireCompressors('zstd')).toEqual([]);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('a zlib connection works end to end', () => {
  test('reads and writes through a compressed connection', async () => {
    const conn = await mongoose.createConnection(process.env.MONGO_TEST_URI, { compressors: ['zlib'], dbName: 'jest_wire_compression' }).asPromise();
    try {
      const coll = conn.db.collection('docs');
      const big = 'x'.repeat(50_000);
      await coll.insertOne({ _id: 1, big });
      const doc = await coll.findOne({ _id: 1 });
      expect(doc.big).toBe(big);
      const { compression } = await conn.db.admin().command({ hello: 1, compression: ['zlib'] });
      expect(compression).toEqual(['zlib']);
    } finally {
      await conn.dropDatabase().catch(() => {});
      await conn.close();
    }
  });
});
