/**
 * Photos and files must reach the server from a real phone.
 *
 * Expo's `fetch` is the global one on the phone. It throws on React Native's
 * old `{ uri, name, type }` file part before anything is sent; the app showed
 * that as "No internet" on face set-up, clock-in and leave certificates. These
 * tests run Expo's OWN multipart builder, so a part it cannot send fails here.
 */
import { convertFormDataAsync } from 'expo/src/winter/fetch/convertFormData';
import { installFormDataPatch } from 'expo/src/winter/FormData';
import { appendFrames, filePart } from '../src/api/hr';
import { ApiError, createHttp, errorRef, failureWords, type TokenPair } from '../src/api/http';

// The phone's FormData is React Native's (with Expo's patch), not Node's: Node
// turns an object part into the text "[object Object]" and would hide the bug.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const PhoneFormData = (require('react-native/Libraries/Network/FormData').default ?? require('react-native/Libraries/Network/FormData')) as typeof FormData;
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
    form.append('frames', { uri: 'file:///cache/a.jpg', name: 'frame-1.jpg', type: 'image/jpeg' } as unknown as Blob);
    await expect(convertFormDataAsync(form)).rejects.toThrow(/Unsupported FormDataPart/);
  });

  test('face frames are sent with their bytes, file name and type', async () => {
    const read = jest.fn(async (_uri: string) => JPEG);
    const form = new PhoneFormData();
    form.append('challengeId', 'c1');
    await appendFrames(
      form,
      [
        { uri: 'file:///cache/a.jpg', mimeType: 'image/jpeg' },
        { uri: 'file:///cache/b.jpg', mimeType: 'image/jpeg' },
      ],
      false,
      read,
    );
    expect(read).not.toHaveBeenCalled(); // read only when the request is sent

    const { body, boundary } = await convertFormDataAsync(form, 'BOUND');
    const sent = text(body);
    expect(boundary).toBe('BOUND');
    expect(read.mock.calls.map((c) => c[0])).toEqual(['file:///cache/a.jpg', 'file:///cache/b.jpg']);
    expect(sent).toContain('content-disposition: form-data; name="challengeId"\r\n\r\nc1');
    expect(sent).toContain('content-disposition: form-data; name="frames"; filename="frame-1.jpg"\r\ncontent-type: image/jpeg\r\n\r\n' + text(JPEG));
    expect(sent).toContain('name="frames"; filename="frame-2.jpg"');
    expect(sent.endsWith('--BOUND--\r\n')).toBe(true);
  });

  test('a leave certificate keeps its own name and type', async () => {
    const form = new PhoneFormData();
    form.append('file', filePart('file:///cache/note.pdf', 'note.pdf', 'application/pdf', async () => JPEG));
    const sent = text((await convertFormDataAsync(form, 'B')).body);
    expect(sent).toContain('name="file"; filename="note.pdf"\r\ncontent-type: application/pdf');
  });

  test('a file that is gone from the phone fails the send instead of sending an empty part', async () => {
    const form = new PhoneFormData();
    form.append('file', filePart('file:///gone', 'x.jpg', 'image/jpeg', async () => { throw new Error('gone'); }));
    await expect(convertFormDataAsync(form)).rejects.toThrow('gone');
  });
});

describe('a request the phone could not build is not passed off as bad signal', () => {
  const tokens = { load: async (): Promise<TokenPair> => ({ accessToken: 'a', refreshToken: 'r', signedIn: true }), save: async () => {} };

  test("the reference line carries fetch's own words", async () => {
    const http = createHttp({
      baseUrl: 'https://api.test/api/v1',
      fetch: async () => { throw new Error('Unsupported FormDataPart implementation'); },
      tokens,
    });
    const err = await http.upload('/hr/me/face/enrol', new PhoneFormData()).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(errorRef('upload', err)).toBe('upload · no-answer OFFLINE · Unsupported FormDataPart implementation');
  });

  test('the words are letters only and short: no address, number or token leaks into a screenshot', () => {
    expect(failureWords(new Error('fetch failed: Unable to resolve host "api.x.com": 10.0.0.2 token=abc123'))).toBe('Unable to resolve host api x com token a');
    expect(failureWords(undefined)).toBe('');
    expect(errorRef('upload', new ApiError('x', 0, 'TIMEOUT'))).toBe('upload · no-answer TIMEOUT');
  });
});
