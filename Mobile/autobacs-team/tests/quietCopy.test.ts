/** "Alarm volume" for a picked song: the quieter copy of its clip, and what happens when that cannot be made. */
const mockDisk = new Map<string, Uint8Array>();
let mockFull = false;
const mockWrites: string[] = [];
jest.mock('expo-file-system', () => ({
  File: class {
    uri: string;
    constructor(mockUri: string) { this.uri = mockUri; }
    get exists() { return mockDisk.has(this.uri); }
    get size() { return mockDisk.get(this.uri)?.length ?? 0; }
    async bytes() { const b = mockDisk.get(this.uri); if (!b) throw new Error('missing'); return b; }
    create() { mockDisk.set(this.uri, new Uint8Array()); }
    write(b: Uint8Array) { if (mockFull) throw new Error('no space'); mockWrites.push(this.uri); mockDisk.set(this.uri, b); }
  },
}));

import { clipAtVolume, quieterWav } from '../src/alarms/quietCopy';

const CLIP = 'file:///data/alarm-tones/tone-1.wav';
function wav(samples: number[]): Uint8Array {
  const b = new Uint8Array(44 + samples.length * 2);
  const v = new DataView(b.buffer);
  [...'RIFF'].forEach((c, i) => (b[i] = c.charCodeAt(0)));
  [...'data'].forEach((c, i) => (b[36 + i] = c.charCodeAt(0)));
  v.setUint16(34, 16, true);
  v.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => v.setInt16(44 + i * 2, s, true));
  return b;
}
const read = (b: Uint8Array) => Array.from(new Int16Array(b.slice(44).buffer));

beforeEach(() => {
  mockDisk.clear();
  mockWrites.length = 0;
  mockFull = false;
  mockDisk.set(CLIP, wav([1000, -1000, 32767, -32768, 0]));
});

test('every sample is scaled; the header, the length and the original stay the same', () => {
  const src = wav([1000, -1000, 32767, -32768, 0]);
  const out = quieterWav(src, 0.4);
  expect(read(out)).toEqual([400, -400, 13106, -13107, 0]);
  expect(Array.from(out.slice(0, 44))).toEqual(Array.from(src.slice(0, 44)));
  expect(read(src)[0]).toBe(1000);
});

test('bytes that start in the middle of a bigger buffer still work', () => {
  const src = wav([1000, 2000]);
  const big = new Uint8Array(src.length + 1);
  big.set(src, 1);
  expect(read(quieterWav(big.subarray(1), 0.2))).toEqual([200, 400]);
});

test('Loudest plays the clip itself; each lower step has its own copy, made once', async () => {
  expect(await clipAtVolume(CLIP, 100)).toBe(CLIP);
  const loud = await clipAtVolume(CLIP, 75);
  const soft = await clipAtVolume(CLIP, 25);
  expect(loud).toBe('file:///data/alarm-tones/tone-1-v75.wav');
  expect(read(mockDisk.get(loud)!)[0]).toBe(650);
  expect(read(mockDisk.get(soft)!)[0]).toBe(200);
  await clipAtVolume(CLIP, 25);
  expect(mockWrites).toHaveLength(2);
  expect(read(mockDisk.get(CLIP)!)[0]).toBe(1000);
});

test('a half-written copy is made again', async () => {
  mockDisk.set('file:///data/alarm-tones/tone-1-v50.wav', new Uint8Array(10));
  expect(read(mockDisk.get(await clipAtVolume(CLIP, 50))!)[0]).toBe(400);
});

test('phone full, or a file that is not our clip: the song still rings, at its own loudness', async () => {
  mockFull = true;
  expect(await clipAtVolume(CLIP, 50)).toBe(CLIP);
  mockFull = false;
  mockDisk.set(CLIP, new Uint8Array(100));
  expect(await clipAtVolume(CLIP, 50)).toBe(CLIP);
});
