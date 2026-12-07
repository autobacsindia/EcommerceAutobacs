/**
 * Add a file to a lesson — RV web's useAddLessonFile, in the same three steps:
 *   1. POST /staff/lessons/:id/upload-target { contentType, size } → a one-time private address
 *   2. PUT the file straight to storage, with the content type the address was signed for
 *   3. POST /staff/lessons/:id/files { key, name } → the server reads the file back
 *      (its real size and first bytes) before attaching it
 * The address is used once and never stored or logged.
 */
import type { LearnApi, Lesson } from '../api/learn';
import { uploadName, type PickedFile } from '../lib/attachments';
import { lessonFileProblem, lessonFileType } from '../lib/learn';
import { sendFile, type UploadRequest, type UploadSent } from './returnUpload';

export const LESSON_UPLOAD_FAILED = 'The file did not upload. Check your connection and try again.';
const MISCONFIGURED = 'File upload is misconfigured. Please tell the admin.';

type Send = (file: PickedFile, req: UploadRequest, onProgress: (pct: number) => void, signal: AbortSignal) => Promise<UploadSent>;

/** The name the lesson shows, with the extension its type needs (a shrunk photo is a .jpg). */
export const lessonUploadName = (file: PickedFile): string => {
  const picked = String(file.name || '').split(/[\\/]/).pop() || '';
  return lessonFileType(picked) && !file.mimeType.startsWith('image/') ? picked : uploadName(file);
};

export async function addLessonFile(
  api: Pick<LearnApi, 'lessonUploadTarget' | 'attachLessonFile'>, lessonId: string, file: PickedFile,
  onProgress: (pct: number) => void, signal: AbortSignal, send: Send = sendFile,
): Promise<Lesson> {
  const name = lessonUploadName(file);
  const problem = lessonFileProblem({ name, size: file.size });
  if (problem) throw new Error(problem);
  const target = await api.lessonUploadTarget(lessonId, { contentType: lessonFileType(name), size: file.size as number });
  if (!target.demo) {
    if (!/^https:\/\/[^\s/]+/i.test(target.uploadUrl)) throw new Error(MISCONFIGURED);
    // Must match what the address was signed with.
    const sent = await send(file, { url: target.uploadUrl, method: 'PUT', contentType: target.contentType }, onProgress, signal);
    if (sent.status < 200 || sent.status >= 300) throw new Error(LESSON_UPLOAD_FAILED);
  }
  return api.attachLessonFile(lessonId, { key: target.key, name });
}
