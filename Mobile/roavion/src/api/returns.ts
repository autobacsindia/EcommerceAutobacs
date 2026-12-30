/**
 * Returns: the customer's own return requests, the server's refund estimate,
 * and uploading the photos and unboxing video.
 *
 * Files go straight from the phone to the store the server names (R2 or
 * Cloudinary) with a short-lived signed target; the app then sends only the
 * file's id. The server re-reads size and format from the store itself.
 */
import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { api } from './client';
import type { ExistingReturn, ReturnRefund, UploadedFile } from '../returns/rules';

// ── reads ────────────────────────────────────────────────────────────────────

export interface CustomerReturn extends ExistingReturn {
  id: string;
  createdAt: string;
  rejectionReason: string | null;
  items: { orderItemId: string | null; productId: string | null; quantity: number; name: string; reason: string }[];
  /** The pickup courier and its AWB, once booked. */
  courier: { provider: string; trackingNumber: string } | null;
  inspectionPassed: boolean | null;
  refund: ReturnRefund;
}

interface RawReturn {
  _id?: string;
  status?: string;
  createdAt?: string;
  rejectionReason?: string | null;
  items?: { orderItemId?: string | null; product?: { _id?: string; name?: string } | string | null; quantity?: number; reason?: string }[];
  courier?: { provider?: string; trackingNumber?: string } | null;
  inspection?: { passed?: boolean } | null;
  refund?: { status?: string; finalAmount?: number | null; method?: string } | null;
}

/** Every return on ONE of the customer's orders (a handful at most; the server bounds it). */
export async function fetchOrderReturns(orderId: string, signal?: AbortSignal): Promise<CustomerReturn[]> {
  const res = await api.get<{ requests?: RawReturn[] }>(`/returns/my-returns?orderId=${encodeURIComponent(orderId)}`, signal);
  return (res.requests ?? []).map((r) => ({
    id: r._id ?? '',
    status: r.status ?? 'pending',
    createdAt: r.createdAt ?? '',
    rejectionReason: r.rejectionReason ?? null,
    items: (r.items ?? []).map((i) => ({
      orderItemId: i.orderItemId ? String(i.orderItemId) : null,
      productId: typeof i.product === 'string' ? i.product : i.product?._id ?? null,
      quantity: i.quantity ?? 0,
      name: (typeof i.product === 'object' && i.product?.name) || '',
      reason: i.reason ?? '',
    })),
    courier: r.courier?.trackingNumber ? { provider: r.courier.provider ?? '', trackingNumber: r.courier.trackingNumber } : null,
    inspectionPassed: typeof r.inspection?.passed === 'boolean' ? r.inspection.passed : null,
    refund: {
      status: r.refund?.status ?? '',
      finalAmount: typeof r.refund?.finalAmount === 'number' ? r.refund.finalAmount : null,
      method: r.refund?.method ?? '',
    },
  }));
}

/** What the server says would come back, in rupees. Never worked out in the app. */
export interface ReturnEstimate {
  goods: number;
  shippingShare: number;
  total: number;
  pickupCostDeducted: boolean;
  installationOnBill: boolean;
}

export async function fetchReturnEstimate(body: Record<string, unknown>, signal?: AbortSignal): Promise<ReturnEstimate | null> {
  const res = await api.post<{ estimate?: Partial<ReturnEstimate> }>('/returns/estimate', body, signal);
  const e = res.estimate;
  if (typeof e?.total !== 'number') return null;
  return {
    goods: e.goods ?? 0,
    shippingShare: e.shippingShare ?? 0,
    total: e.total,
    pickupCostDeducted: e.pickupCostDeducted === true,
    installationOnBill: e.installationOnBill === true,
  };
}

export async function createReturn(body: Record<string, unknown>): Promise<void> {
  await api.post('/returns', body);
}

// ── uploads ──────────────────────────────────────────────────────────────────

interface R2Target { slot: string; uploadUrl: string; key: string; contentType: string }
type Credentials =
  | { provider: 'r2'; uploads?: R2Target[] }
  | { provider?: 'cloudinary'; cloudName: string; apiKey: string; timestamp: number; folder: string; type: string; signature: string };

export interface PickedFile {
  uri: string;
  /** e.g. image/jpeg, video/mp4. */
  contentType: string;
}

const FAILED = 'Upload failed. Check your internet and try again.';

/** PUT the raw bytes to a presigned R2 URL. */
async function putToR2(file: PickedFile, target: R2Target, onProgress: (fraction: number) => void): Promise<void> {
  const headers = { 'Content-Type': target.contentType };
  if (Platform.OS === 'web') {
    const blob = await (await fetch(file.uri)).blob();
    const res = await fetch(target.uploadUrl, { method: 'PUT', headers, body: blob });
    if (!res.ok) throw new Error(`Upload failed (${res.status}). Please try again.`);
    return;
  }
  const task = FileSystem.createUploadTask(
    target.uploadUrl,
    file.uri,
    { httpMethod: 'PUT', uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT, headers },
    (p) => { if (p.totalBytesExpectedToSend > 0) onProgress(p.totalBytesSent / p.totalBytesExpectedToSend); },
  );
  const res = await task.uploadAsync();
  if (!res || res.status < 200 || res.status >= 300) throw new Error(res ? `Upload failed (${res.status}). Please try again.` : FAILED);
}

/** Signed multipart POST to Cloudinary; returns the file id it assigned. */
async function postToCloudinary(
  file: PickedFile,
  sig: Extract<Credentials, { cloudName: string }>,
  resourceType: 'video' | 'image',
  onProgress: (fraction: number) => void,
): Promise<string> {
  const url = `https://api.cloudinary.com/v1_1/${encodeURIComponent(sig.cloudName)}/${resourceType}/upload`;
  const parameters = {
    api_key: sig.apiKey, timestamp: String(sig.timestamp), folder: sig.folder, type: sig.type, signature: sig.signature,
  };
  let body: string;
  if (Platform.OS === 'web') {
    const fd = new FormData();
    fd.append('file', await (await fetch(file.uri)).blob());
    for (const [k, v] of Object.entries(parameters)) fd.append(k, v);
    const res = await fetch(url, { method: 'POST', body: fd });
    if (!res.ok) throw new Error(`Upload failed (${res.status}). Please try again.`);
    body = await res.text();
  } else {
    const task = FileSystem.createUploadTask(
      url,
      file.uri,
      { httpMethod: 'POST', uploadType: FileSystem.FileSystemUploadType.MULTIPART, fieldName: 'file', mimeType: file.contentType, parameters },
      (p) => { if (p.totalBytesExpectedToSend > 0) onProgress(p.totalBytesSent / p.totalBytesExpectedToSend); },
    );
    const res = await task.uploadAsync();
    if (!res || res.status < 200 || res.status >= 300) throw new Error(res ? `Upload failed (${res.status}). Please try again.` : FAILED);
    body = res.body;
  }
  let id: unknown;
  try {
    id = (JSON.parse(body) as { public_id?: unknown }).public_id;
  } catch {
    id = null;
  }
  if (typeof id !== 'string' || !id) throw new Error('Upload did not finish. Please try again.');
  return id;
}

/**
 * Upload one evidence file. `slot` is the server's name for where it belongs
 * ("video", "photo0"…"photo4"): each slot gets its own signed target, so a file
 * cannot be passed off as another kind to dodge a size limit.
 */
export async function uploadReturnFile(
  file: PickedFile,
  slot: string,
  resourceType: 'video' | 'image',
  onProgress: (fraction: number) => void,
): Promise<UploadedFile> {
  const creds = await api.post<Credentials>('/returns/upload-signature', {
    files: [{ slot, contentType: file.contentType || 'application/octet-stream' }],
  });
  try {
    if (creds.provider === 'r2') {
      const target = creds.uploads?.find((t) => t.slot === slot) ?? creds.uploads?.[0];
      if (!target) throw new Error('Upload could not be prepared. Please try again.');
      await putToR2(file, target, onProgress);
      onProgress(1);
      return { publicId: target.key, provider: 'r2', resourceType };
    }
    const publicId = await postToCloudinary(file, creds, resourceType, onProgress);
    onProgress(1);
    return { publicId, provider: 'cloudinary', resourceType };
  } catch (err) {
    // A dropped connection surfaces as a bare network error: say something useful.
    const message = (err as Error)?.message || '';
    throw new Error(/upload/i.test(message) ? message : FAILED, { cause: err });
  }
}
