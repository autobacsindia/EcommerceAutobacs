/**
 * A return's evidence (the customer's photos and unboxing video) goes straight
 * from the phone to private storage — RV web's lib/returnUploads.ts. Our API
 * only hands out a short-lived upload target and later receives the file's
 * reference, which it checks again in storage (size and type, by the bytes).
 *
 *   r2          one presigned PUT per file
 *   cloudinary  a signed multipart POST
 *
 * On the phone the file is streamed from its place on disk by expo-file-system
 * — a 100 MB video is never read into JavaScript memory. In the web preview the
 * browser sends the chosen file itself. Progress is reported and the upload can
 * be cancelled. The upload address is used once and never stored or logged.
 */
import { Platform } from 'react-native';
import { File, UploadType } from 'expo-file-system';
import type { PickedFile } from '../lib/attachments';
import { evidenceContentType, evidenceProblem, evidenceSlot, type EvidenceRef } from '../lib/returnRaise';

export type R2Target = { slot: string; uploadUrl: string; key: string; contentType: string };
export type ReturnCredentials =
  | { provider?: 'cloudinary'; cloudName: string; apiKey: string; timestamp: number; folder: string; type: string; signature: string }
  | { provider: 'r2'; folder: string; uploads: R2Target[] }
  /** The demo (EXPO_PUBLIC_WS_MOCK=1): nothing leaves the phone. */
  | { provider: 'mock' };

export class UploadCancelled extends Error {
  constructor() { super('Upload cancelled.'); this.name = 'UploadCancelled'; }
}
const FAILED = 'The file did not upload. Check your connection and try again.';
const MISCONFIGURED = 'File upload is misconfigured. Please tell the admin.';

const isHttps = (url: string) => /^https:\/\/[^\s/]+/i.test(url);

type Sent = { status: number; body: string };
type Request = {
  url: string; method: 'PUT' | 'POST'; contentType: string;
  /** Multipart fields (Cloudinary); absent = the file is the whole body (R2). */
  fields?: Record<string, string>;
};

/** Phone: stream the file from disk. */
function sendNative(file: PickedFile, req: Request, onProgress: (pct: number) => void, signal: AbortSignal): Promise<Sent> {
  const task = new File(file.uri).createUploadTask(req.url, {
    httpMethod: req.method,
    uploadType: req.fields ? UploadType.MULTIPART : UploadType.BINARY_CONTENT,
    ...(req.fields ? { fieldName: 'file', mimeType: req.contentType, parameters: req.fields } : { headers: { 'Content-Type': req.contentType } }),
    sessionType: 'foreground',
    signal,
    onProgress: ({ bytesSent, totalBytes }) => { if (totalBytes > 0) onProgress(Math.min(100, Math.round((bytesSent / totalBytes) * 100))); },
  });
  return task.uploadAsync().then((r) => ({ status: r.status, body: r.body })).finally(() => task.release());
}

/** Web preview: the browser's own upload (XHR, for progress). */
async function sendWeb(file: PickedFile, req: Request, onProgress: (pct: number) => void, signal: AbortSignal): Promise<Sent> {
  const blob = await (await fetch(file.uri)).blob();
  return new Promise<Sent>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(req.method, req.url, true);
    let body: Blob | FormData = blob;
    if (req.fields) {
      const fd = new FormData();
      fd.append('file', blob, file.name || 'file');
      for (const [k, v] of Object.entries(req.fields)) fd.append(k, v);
      body = fd;
    } else {
      xhr.setRequestHeader('Content-Type', req.contentType);
    }
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    xhr.onload = () => resolve({ status: xhr.status, body: xhr.responseText });
    xhr.onerror = () => reject(new Error(FAILED));
    xhr.onabort = () => reject(new UploadCancelled());
    signal.addEventListener('abort', () => xhr.abort());
    xhr.send(body);
  });
}

/** Send one file to a signed upload address (phone: streamed from disk; web preview: the browser's own upload). */
export const sendFile = (file: PickedFile, req: Request, onProgress: (pct: number) => void, signal: AbortSignal): Promise<Sent> =>
  (Platform.OS === 'web' ? sendWeb : sendNative)(file, req, onProgress, signal);
export type { Request as UploadRequest, Sent as UploadSent };

/** The reference the API stores, from what storage answered. Pure — tested. */
export function refFromUpload(creds: ReturnCredentials, slot: string, sent: Sent, name: string): EvidenceRef {
  if (sent.status < 200 || sent.status >= 300) throw new Error(FAILED);
  if (creds.provider === 'r2') {
    const target = creds.uploads.find((t) => t.slot === slot) || creds.uploads[0];
    return { publicId: target.key, provider: 'r2', name };
  }
  let id = '';
  try { id = String((JSON.parse(sent.body) as { public_id?: string }).public_id || ''); } catch { id = ''; }
  if (!id) throw new Error('Upload did not return a file id.');
  return { publicId: id, provider: 'cloudinary', name };
}

/** Where and how to send the file for these credentials. Pure — tested. */
export function uploadRequest(creds: ReturnCredentials, slot: string, kind: 'photo' | 'video', contentType: string): Request {
  if (creds.provider === 'mock') throw new Error(MISCONFIGURED);
  if (creds.provider === 'r2') {
    // Matched by slot, not position (as RV web).
    const target = creds.uploads.find((t) => t.slot === slot) || creds.uploads[0];
    if (!target) throw new Error('Upload could not be prepared. Please try again.');
    if (!isHttps(target.uploadUrl)) throw new Error(MISCONFIGURED);
    // The type must be the one the address was signed with.
    return { url: target.uploadUrl, method: 'PUT', contentType: target.contentType };
  }
  if (!/^[\w-]+$/.test(creds.cloudName || '')) throw new Error(MISCONFIGURED);
  return {
    url: `https://api.cloudinary.com/v1_1/${creds.cloudName}/${kind === 'video' ? 'video' : 'image'}/upload`,
    method: 'POST',
    contentType,
    fields: { api_key: creds.apiKey, timestamp: String(creds.timestamp), folder: creds.folder, type: creds.type, signature: creds.signature },
  };
}

export type EvidenceUpload = { done: Promise<EvidenceRef>; cancel: () => void };

/**
 * Upload one photo or the video. `index` is the photo's slot number.
 * `getTargets` is the API call (POST /staff/returns/upload-targets). Rejects
 * with UploadCancelled when cancelled; the half-sent file is never referenced.
 */
export function uploadEvidence(
  file: PickedFile, kind: 'photo' | 'video', index: number,
  getTargets: (slot: string, contentType: string) => Promise<ReturnCredentials>,
  onProgress: (pct: number) => void = () => {},
): EvidenceUpload {
  const abort = new AbortController();
  const run = async (): Promise<EvidenceRef> => {
    const problem = evidenceProblem(kind, file);
    if (problem) throw new Error(problem);
    const slot = evidenceSlot(kind, index);
    const contentType = evidenceContentType(kind, file);
    const name = file.name || (kind === 'video' ? 'Video' : `Photo ${index + 1}`);
    const creds = await getTargets(slot, contentType);
    if (abort.signal.aborted) throw new UploadCancelled();
    if (creds.provider === 'mock') {
      for (const pct of [25, 50, 75, 100]) {
        await new Promise((r) => setTimeout(r, 250));
        if (abort.signal.aborted) throw new UploadCancelled();
        onProgress(pct);
      }
      return { publicId: `demo/${slot}-${Date.now()}`, provider: 'r2', name };
    }
    const req = uploadRequest(creds, slot, kind, contentType);
    try {
      const sent = await (Platform.OS === 'web' ? sendWeb : sendNative)(file, req, onProgress, abort.signal);
      if (abort.signal.aborted) throw new UploadCancelled();
      return refFromUpload(creds, slot, sent, name);
    } catch (e) {
      if (abort.signal.aborted || e instanceof UploadCancelled) throw new UploadCancelled();
      // Never pass on the raw error: it can carry the signed address.
      throw new Error(e instanceof Error && (e.message === FAILED || e.message === 'Upload did not return a file id.') ? e.message : FAILED);
    }
  };
  return { done: run(), cancel: () => abort.abort() };
}
