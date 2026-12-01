/** The API the screens import. */
import { http, API_URL } from './client';
import { createChatApi } from './chat';
import { fileUrl } from '../lib/files';

export const api = createChatApi(http);
export { http, API_URL };

/** A chat file's full address (attachments come as /api/v1/… paths) + the auth header to load it. */
export async function fileSource(url: string): Promise<{ uri: string; headers: Record<string, string> }> {
  return { uri: fileUrl(API_URL, url), headers: await http.authHeader() };
}

export { ApiError, errorMessage } from './http';
export type * from './types';
