/** The API the screens import. */
import { http, API_URL } from './client';
import { Platform } from 'react-native';
import { createChatApi, filePart, type ToPart } from './chat';
import { fileUrl, isOurFile } from '../lib/files';

/** A file on the phone's disk as bytes, read only when the upload is sent. */
async function readFileBytes(uri: string): Promise<Uint8Array> {
  // Lazy so the web build never loads the native file module.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { File } = require('expo-file-system') as typeof import('expo-file-system');
  const file = new File(uri);
  if (!file.exists) throw new Error('The file to send is no longer on this phone. Please pick it again.');
  return file.bytes();
}

/** Web pickers give blob:/data: addresses the browser can read; the phone needs a part that carries its bytes. */
const toPart: ToPart = async (f) =>
  Platform.OS === 'web' ? (await fetch(f.uri)).blob() : filePart(f.uri, f.name, f.mime, readFileBytes);

export const api = createChatApi(http, toPart);
export { http, API_URL };

/** A chat file's full address (attachments come as /api/v1/… paths) + the auth header to load it. */
export async function fileSource(url: string): Promise<{ uri: string; headers: Record<string, string> }> {
  const uri = fileUrl(API_URL, url);
  // The sign-in header goes to our own server only — never to another site that hosts a photo.
  return { uri, headers: isOurFile(API_URL, uri) ? await http.authHeader() : {} };
}

export { ApiError, errorMessage } from './http';
export type * from './types';
