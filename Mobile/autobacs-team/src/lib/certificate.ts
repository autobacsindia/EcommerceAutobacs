/**
 * Medical certificate for long sick leave. The SERVER decides (LeaveType
 * `documentAfterDays`, snapshot `documentRequired` on the request, and HR's
 * final approval is refused without it); this file only mirrors the rule so the
 * form can say so before sending, and checks a picked file before upload.
 */
import type { LeaveRequest, LeaveType } from '../api/types';

/** A file chosen on the phone (camera photo, gallery photo or PDF). */
export type PickedFile = { uri: string; name: string; mimeType: string; size?: number | null };

export const CERT_MAX_BYTES = 10 * 1024 * 1024;
export const CERT_TYPES = Object.freeze(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);

const EXT_TYPES: Record<string, string> = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

/** N in "more than N days needs a certificate"; 0 = never. */
export const certificateAfterDays = (type?: Pick<LeaveType, 'documentAfterDays'> | null): number => Math.max(0, Number(type?.documentAfterDays) || 0);

/** Same rule as the server: more than N days (half days count). */
export function needsCertificate(type: Pick<LeaveType, 'documentAfterDays'> | null | undefined, halfDays: number | null): boolean {
  const n = certificateAfterDays(type);
  return n > 0 && halfDays !== null && halfDays > n * 2;
}

export const certificateRule = (n: number) =>
  `More than ${n} ${n === 1 ? 'day' : 'days'} of sick leave needs a medical certificate (a photo or PDF from the doctor). You can add it now or later from your request.`;

/** Fill in a missing/odd type from the file name; `image/jpg` → `image/jpeg`. */
export function normaliseFile(f: PickedFile): PickedFile {
  let mime = String(f.mimeType || '').toLowerCase();
  if (mime === 'image/jpg') mime = 'image/jpeg';
  if (!CERT_TYPES.includes(mime)) {
    const ext = (f.name.split('.').pop() || '').toLowerCase();
    mime = EXT_TYPES[ext] ?? mime;
  }
  return { ...f, mimeType: mime, name: f.name || `certificate.${mime === 'application/pdf' ? 'pdf' : 'jpg'}` };
}

/** Why this file can't be sent, or null when it's fine. */
export function checkPickedFile(f: PickedFile): string | null {
  if (!CERT_TYPES.includes(f.mimeType)) return 'Use a PDF or a photo (JPG, PNG or WebP).';
  if (f.size && f.size > CERT_MAX_BYTES) return 'That file is too big. It can be up to 10 MB — take a photo instead.';
  return null;
}

/** For a request row: does it still need the certificate, or has one been added? */
export function certificateState(r: Pick<LeaveRequest, 'status' | 'documentRequired' | 'certificate'>): 'added' | 'needed' | 'none' {
  if (r.certificate) return 'added';
  if (r.documentRequired && (r.status === 'pending_head' || r.status === 'pending_hr')) return 'needed';
  return 'none';
}
