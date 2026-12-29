/**
 * The photos of a clock-in saved without signal (29 Dec 2026): `move()` had become
 * asynchronous, so the saved address was the OLD one. The clock-in could never be
 * sent, and the next start of the app deleted its photos as unused.
 */
import { Directory, File, Paths } from 'expo-file-system';
import { findFrames, keepFramesForQueue, sweepOrphanFrames } from '../src/punch/storage';

function photo(name: string): { uri: string; mimeType: 'image/jpeg' } {
  const f = new File(Paths.cache, name);
  f.create();
  f.write(new Uint8Array([1, 2, 3]));
  return { uri: f.uri, mimeType: 'image/jpeg' };
}
// On a phone the move ends later, and only then does the file know its new address.
// The stand-in does it at once, which is how this was missed.
const realMove = File.prototype.move;
beforeAll(() => {
  File.prototype.move = async function (this: File, ...args: Parameters<typeof realMove>) {
    await new Promise((r) => setTimeout(r, 5));
    return realMove.apply(this, args);
  };
});
afterAll(() => {
  File.prototype.move = realMove;
});

const settle = () => new Promise((r) => setTimeout(r, 20));

test('the saved address is where the photo really is, and it survives the next start', async () => {
  const kept = await keepFramesForQueue([photo('a.jpg')]);
  expect(kept[0].uri).toContain('punch-frames');
  expect(new File(kept[0].uri).exists).toBe(true);
  await settle();
  await sweepOrphanFrames(new Set(kept.map((f) => f.uri)));
  expect(new File(kept[0].uri).exists).toBe(true);
});

test('a clock-in saved by the old version: its photo is not deleted, and is found again', async () => {
  const old = photo('b.jpg');
  const dir = new Directory(Paths.document, 'punch-frames');
  if (!dir.exists) dir.create({ intermediates: true });
  await new File(old.uri).move(dir); // the queue still says cache/b.jpg
  await sweepOrphanFrames(new Set([old.uri]));
  const found = await findFrames([old]);
  expect(found?.[0].uri).toContain('punch-frames/b.jpg');
  expect(await new File(found![0].uri).bytes()).toHaveLength(3);
});

test('photos nothing is waiting for are still cleaned away', async () => {
  const [stray] = await keepFramesForQueue([photo('stray.jpg')]);
  await settle();
  await sweepOrphanFrames(new Set());
  expect(new File(stray.uri).exists).toBe(false);
});

test('a photo that is gone is said to be gone', async () => {
  expect(await findFrames([{ uri: 'file:///mock/cache/gone.jpg', mimeType: 'image/jpeg' }])).toBeNull();
});
