/**
 * A photo must really leave the phone. Expo's fetch builds the upload, so its
 * OWN builder (convertFormData.ts) is what these tests run: a part it cannot
 * send fails here instead of on a customer's phone. Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { filePart } from '../filePart.ts';

const src = fileURLToPath(new URL('../../../node_modules/expo/src/winter/fetch/convertFormData.ts', import.meta.url));
const out = await build({ entryPoints: [src], bundle: true, write: false, format: 'esm', platform: 'neutral', logLevel: 'silent' });
const { convertFormDataAsync } = await import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);

// The phone's FormData keeps object parts as they are; Node's would turn one into
// the text "[object Object]" and hide the fault.
const phoneForm = (...parts) => ({ entries: () => parts });
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const latin = (b) => Buffer.from(b).toString('latin1');

test("the old { uri, name, type } part is refused by Expo's fetch (the profile photo fault)", async () => {
  const form = phoneForm(['avatar', { uri: 'file:///cache/a.jpg', name: 'avatar.jpg', type: 'image/jpeg' }]);
  await assert.rejects(convertFormDataAsync(form, 'B'), /Unsupported FormDataPart/);
});

test('a photo is sent with its bytes, field, file name and type, read only when sending', async () => {
  const read = [];
  const part = filePart('file:///cache/a.jpg', 'avatar.jpg', 'image/jpeg', async (uri) => (read.push(uri), JPEG));
  assert.deepEqual(read, []);
  const { body } = await convertFormDataAsync(phoneForm(['avatar', part]), 'B');
  assert.deepEqual(read, ['file:///cache/a.jpg']);
  assert.equal(
    latin(body),
    `--B\r\ncontent-disposition: form-data; name="avatar"; filename="avatar.jpg"\r\ncontent-type: image/jpeg\r\n\r\n${latin(JPEG)}\r\n--B--\r\n`,
  );
});

test('a photo that is gone from the phone fails the send, never an empty upload', async () => {
  const part = filePart('file:///gone.jpg', 'a.jpg', 'image/jpeg', async () => { throw new Error('gone'); });
  await assert.rejects(convertFormDataAsync(phoneForm(['avatar', part]), 'B'), /gone/);
});
