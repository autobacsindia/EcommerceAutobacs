/**
 * A file on the phone's disk, as a part of a multipart upload.
 *
 * The global `fetch` on the phone is Expo's. It refuses React Native's old
 * `{ uri, name, type }` part ("Unsupported FormDataPart implementation") before
 * anything is sent, and the profile photo showed that as "No internet
 * connection" to everybody. It accepts any object that can hand over its bytes,
 * so give it that. The file is read only when the request is sent.
 *
 * Pure (the reader is passed in), so src/net/__tests__/filePart.test.mjs runs it
 * through Expo's own multipart builder.
 */
export type ReadFile = (uri: string) => Promise<Uint8Array>;

export function filePart(uri: string, name: string, type: string, readFile: ReadFile): Blob {
  return { name, type, bytes: () => readFile(uri) } as unknown as Blob;
}
