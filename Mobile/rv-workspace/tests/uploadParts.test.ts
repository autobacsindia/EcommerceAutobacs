/**
 * Photos and files must reach the server from a real phone.
 *
 * Expo's `fetch` is the global one on the phone. It throws on React Native's
 * old `{ uri, name, type }` file part before anything is sent, which the app
 * showed as "No internet" (task photos, bills, proofs, parcel photos, avatar).
 * These tests run Expo's OWN multipart builder, so a part it cannot send fails
 * here. Same bug and fix as the RV Team app (PR #931).
 */
import { convertFormDataAsync } from 'expo/src/winter/fetch/convertFormData';
import { installFormDataPatch } from 'expo/src/winter/FormData';
import { filePart, withPhoto } from '../src/api/tasks';

declare const require: (id: string) => { default?: unknown };

// The phone's FormData is React Native's (with Expo's patch), not Node's: Node
// turns an object part into the text "[object Object]" and would hide the bug.
const rnForm = require('react-native/Libraries/Network/FormData');
const PhoneFormData = (rnForm.default ?? rnForm) as typeof FormData;
// Expo's patch adds `entries` as a generator, which this test runner cannot
// iterate; on the phone it yields these same [name, value] pairs.
(PhoneFormData.prototype as unknown as { entries: unknown }).entries = function (this: { _parts: unknown[] }) {
  return this._parts;
};
installFormDataPatch(PhoneFormData);

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const text = (body: Uint8Array) => Array.from(body, (b) => String.fromCharCode(b)).join('');

describe('file parts on the phone', () => {
  test("the old { uri, name, type } part is refused by Expo's fetch (the bug)", async () => {
    const form = new PhoneFormData();
    form.append('files', { uri: 'file:///cache/a.jpg', name: 'a.jpg', type: 'image/jpeg' } as unknown as Blob);
    await expect(convertFormDataAsync(form)).rejects.toThrow(/Unsupported FormDataPart/);
  });

  test('a photo goes out with its bytes, file name and type, read only when sent', async () => {
    const read = jest.fn(async (_uri: string) => JPEG);
    const form = new PhoneFormData();
    form.append('text', 'hello');
    await withPhoto(form, { uri: 'file:///cache/a.jpg', mimeType: 'image/jpeg', name: 'a.jpg' }, false, 'files', 0, read);
    expect(read).not.toHaveBeenCalled();

    const sent = text((await convertFormDataAsync(form, 'BOUND')).body);
    expect(read).toHaveBeenCalledWith('file:///cache/a.jpg');
    expect(sent).toContain('name="text"\r\n\r\nhello');
    expect(sent).toMatch(/name="files"; filename="[^"]+\.jpg"\r\ncontent-type: image\/jpeg\r\n\r\n/);
    expect(sent).toContain(text(JPEG));
    expect(sent.endsWith('--BOUND--\r\n')).toBe(true);
  });

  test('several bills keep their own field, names and types (a PDF stays a PDF)', async () => {
    const form = new PhoneFormData();
    const read = async () => JPEG;
    await withPhoto(form, { uri: 'file:///c/1.jpg', mimeType: 'image/jpeg' }, false, 'bill', 1, read);
    await withPhoto(form, { uri: 'file:///c/2.pdf', mimeType: 'application/pdf', name: 'bill.pdf' }, false, 'bill', 2, read);
    const sent = text((await convertFormDataAsync(form, 'B')).body);
    expect(sent.match(/name="bill"; filename=/g)).toHaveLength(2);
    expect(sent).toContain('content-type: application/pdf');
  });

  test('a file that is gone from the phone fails the send instead of sending an empty part', async () => {
    const form = new PhoneFormData();
    form.append('file', filePart('file:///gone', 'x.jpg', 'image/jpeg', async () => { throw new Error('gone'); }));
    await expect(convertFormDataAsync(form)).rejects.toThrow('gone');
  });

  test('no photo means no part', async () => {
    const form = new PhoneFormData();
    await withPhoto(form, null, false);
    expect((form as unknown as { _parts: unknown[] })._parts).toHaveLength(0);
  });
});
