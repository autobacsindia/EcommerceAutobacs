/**
 * Photos and files must reach the server from a real phone.
 *
 * Expo's `fetch` is the global one on the phone. It throws on React Native's
 * old `{ uri, name, type }` file part before anything is sent, which the app
 * showed as "No internet" (same fault the staff app fixed in PR #931). These
 * tests run Expo's OWN multipart builder, so a part it cannot send fails here.
 */
import { convertFormDataAsync } from 'expo/src/winter/fetch/convertFormData';
import { installFormDataPatch } from 'expo/src/winter/FormData';
import { createChatApi, filePart, messageForm, type ToPart } from '../src/api/chat';
import type { Http } from '../src/api/http';

// The phone's FormData is React Native's (with Expo's patch), not Node's.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const PhoneFormData = (require('react-native/Libraries/Network/FormData').default ?? require('react-native/Libraries/Network/FormData')) as typeof FormData;
(PhoneFormData.prototype as unknown as { entries: unknown }).entries = function (this: { _parts: unknown[] }) {
  return this._parts;
};
installFormDataPatch(PhoneFormData);

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const text = (body: Uint8Array) => Array.from(body, (b) => String.fromCharCode(b)).join('');

let RealFormData: typeof FormData;
beforeAll(() => {
  RealFormData = globalThis.FormData;
  globalThis.FormData = PhoneFormData;
});
afterAll(() => {
  globalThis.FormData = RealFormData;
});

const phonePart = (read: (uri: string) => Promise<Uint8Array>): ToPart => async (f) => filePart(f.uri, f.name, f.mime, read);

test("the old { uri, name, type } part is refused by Expo's fetch (the bug)", async () => {
  const form = new PhoneFormData();
  form.append('files', { uri: 'file:///cache/a.jpg', name: 'a.jpg', type: 'image/jpeg' } as unknown as Blob);
  await expect(convertFormDataAsync(form)).rejects.toThrow(/Unsupported FormDataPart/);
});

test('a message with files sends text, then each file with its bytes, name and type', async () => {
  const read = jest.fn(async (_uri: string) => JPEG);
  const form = await messageForm(
    {
      text: 'see attached',
      clientId: 'c1',
      files: [
        { uri: 'file:///cache/a.jpg', name: 'a.jpg', mime: 'image/jpeg' },
        { uri: 'file:///cache/b.pdf', name: 'b.pdf', mime: 'application/pdf' },
      ],
    },
    phonePart(read),
  );
  expect(read).not.toHaveBeenCalled(); // read only when the request is sent
  const sent = text((await convertFormDataAsync(form, 'B')).body);
  expect(read.mock.calls.map((c) => c[0])).toEqual(['file:///cache/a.jpg', 'file:///cache/b.pdf']);
  expect(sent).toContain('name="text"\r\n\r\nsee attached');
  expect(sent).toContain('name="files"; filename="a.jpg"\r\ncontent-type: image/jpeg\r\n\r\n' + text(JPEG));
  expect(sent).toContain('name="files"; filename="b.pdf"\r\ncontent-type: application/pdf');
});

test('a file that is gone from the phone fails the send instead of sending an empty part', async () => {
  const form = new PhoneFormData();
  form.append('files', filePart('file:///gone', 'x.jpg', 'image/jpeg', async () => { throw new Error('gone'); }));
  await expect(convertFormDataAsync(form)).rejects.toThrow('gone');
});

test('send and profile photo both upload parts Expo can build', async () => {
  const forms: FormData[] = [];
  const http = { upload: jest.fn(async (_p: string, f: FormData) => { forms.push(f); return {}; }) } as unknown as Http;
  const api = createChatApi(http, phonePart(async () => JPEG));
  await api.send('ch1', { text: '', clientId: 'c2', files: [{ uri: 'file:///x.jpg', name: 'x.jpg', mime: 'image/jpeg', size: 7 }] });
  await api.uploadAvatar({ uri: 'file:///me.jpg', name: 'me.jpg', mime: 'image/jpeg' });
  expect(text((await convertFormDataAsync(forms[0], 'B')).body)).toContain('filename="x.jpg"');
  expect(text((await convertFormDataAsync(forms[1], 'B')).body)).toContain('name="avatar"; filename="me.jpg"');
});
