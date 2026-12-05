/**
 * Browser → private storage for staff files (project updates, task comments and
 * files, team chat). Our API only sees each file's name, type and size, hands
 * back one presigned PUT per file (signed for that exact size), and the bytes go
 * straight to storage. The post that follows carries only the keys.
 *
 * Why: the website reaches the API through its /api proxy, and the host refuses
 * any request body over ~4.5 MB ("Request Entity Too Large
 * FUNCTION_PAYLOAD_TOO_LARGE") — two short phone videos were enough.
 * Server side: Back-end/server/services/directFileUpload.js.
 */
import apiClient from '@/lib/api-client';

type UploadTarget = { key: string; uploadUrl: string; contentType: string };

/** PUT one file at its presigned address. XHR (not fetch) for upload progress. */
function putToStorage(file: File, target: UploadTarget, onProgress: (loaded: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    let safe = false;
    try { safe = new URL(target.uploadUrl).protocol === 'https:'; } catch { safe = false; }
    if (!safe) { reject(new Error('File upload is misconfigured. Please tell the admin.')); return; }
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', target.uploadUrl, true);
    // Must match what the link was signed with.
    xhr.setRequestHeader('Content-Type', target.contentType);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded); };
    const failed = () => reject(Object.assign(new Error(`"${file.name}" did not upload. Check your connection and try again.`), {
      rawData: { message: `"${file.name}" did not upload. Check your connection and try again.` },
    }));
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : failed());
    xhr.onerror = failed;
    xhr.send(file);
  });
}

/**
 * Send files browser → private storage, then return their keys for the post.
 * The request to our API carries only names and sizes, never the bytes, so the
 * website's ~4.5 MB request limit ("Request Entity Too Large") never applies.
 * `onProgress` gets 0–100 over all the files together.
 */
export async function uploadDirect(targetsPath: string, files: File[], onProgress?: (pct: number) => void): Promise<string[]> {
  if (!files.length) return [];
  const { uploads } = await apiClient.post<{ uploads: UploadTarget[] }>(targetsPath, {
    files: files.map((f) => ({ name: f.name, type: f.type, size: f.size })),
  });
  const total = files.reduce((n, f) => n + f.size, 0) || 1;
  const loaded = files.map(() => 0);
  const report = () => onProgress?.(Math.min(100, Math.round((loaded.reduce((a, b) => a + b, 0) / total) * 100)));
  await Promise.all(files.map((f, i) => putToStorage(f, uploads[i], (n) => { loaded[i] = n; report(); })
    .then(() => { loaded[i] = f.size; report(); })));
  return uploads.map((u) => u.key);
}
