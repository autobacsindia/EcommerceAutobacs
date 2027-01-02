/**
 * "Customer needs an installer" on an order — /staff/order-installers. The server
 * decides who may do what (`can`), so nothing here repeats those rules.
 */
import { formatDateIST } from '@/lib/datetime';
import apiClient from '@/lib/api-client';
import { tokenManager } from '@/lib/http/tokenManager';

export type InstallerStatus = 'needed' | 'found' | 'done';

export type FoundInstaller = {
  installerId: string | null; name: string; phone: string; place: string; date: string; workshop?: string; address?: string;
};

// ── The installer journey: from "needed" to "vehicle delivered" ─────────────
export type StageState = 'done' | 'now' | 'problem' | 'later';
export type Stage = { key: string; label: string; state: StageState; at: string | null };
export type StepName = 'customer' | 'ask' | 'agree' | 'before' | 'release' | 'arrived' | 'after' | 'problem' | 'resolve' | 'fitted' | 'handover' | 'undo';
export type Waiting = { key: StepName | 'find'; team: string; text: string; mine?: boolean; date?: string };
export type Signed = { at: string; by: string; note: string; date?: string };
export type CheckPhoto = { id: string; contentType: string; name: string };
export type ProductCheck = Signed & {
  skipped: boolean; late: boolean; answers: { key: string; label: string; wrong: string; ok: boolean }[]; photos: CheckPhoto[];
};
export type ProductProblem = Signed & {
  source: 'before' | 'after' | 'later'; points: string; photos: CheckPhoto[]; closed: (Signed & { how: 'replaced' | 'fine' }) | null;
};
type Product = { before: ProductCheck | null; release?: Signed | null; arrived: Signed | null; after: ProductCheck | null; problem: ProductProblem | null };
export type Journey = Product & {
  /** In the order life cycle: checked when it reaches us, and only then sent to the garage. */
  lifeCycle?: boolean;
  stages: Stage[];
  /** The order was cancelled or returned: nothing is waiting on anyone. */
  stopped: boolean;
  waiting: Waiting[];
  checklist: { key: string; label: string }[];
  customer: Signed | null;
  ask: Signed | null;
  agreed: Signed | null;
  fitted: Signed | null;
  handover: Signed | null;
  rounds: (Product & { why: string; at: string; installerName: string })[];
  can: Record<StepName, boolean>;
  /** The customer's date email: sent by us (`auto`) or GTM tells them, and what they were last told. */
  message?: { auto: boolean; at: string | null; upToDate: boolean };
  undo: 'arrived' | 'fitted' | 'handover' | null;
};

export type InstallerRequest = {
  status: InstallerStatus;
  statusLabel: string;
  note: string;
  neededAt: string;
  neededBy: string;
  neededByTeam: string;
  installer: FoundInstaller | null;
  operationsNote: string;
  updatedAt: string;
};

export type OrderInstaller = {
  orderId: string;
  /** Sent back with every change, so an edit made from an old copy is refused. */
  rev: number;
  request: InstallerRequest | null;
  waitingForPayment: boolean;
  /** Null while the installer journey is switched off. */
  journey?: Journey | null;
  can: { mark: boolean; editNote: boolean; remove: boolean; record: boolean };
  history: { at: string; by: string; team: string; action: string; note: string }[];
};

export type InstallerRequestRow = {
  id: string;
  orderNumber: string;
  createdAt: string;
  orderStatus: string;
  customer: { name: string; phone: string };
  city: string;
  soldBy: string;
  items: string[];
  request: InstallerRequest;
  journey?: { waiting: Waiting[]; stage: { key: string; label: string; state: StageState }; customerDate: string };
};
export type InstallerRequestPage = { requests: InstallerRequestRow[]; nextCursor: string | null; journey?: boolean };

export type DetailsInput = {
  status: InstallerStatus; name: string; phone: string; place: string; date: string; note: string; installerId: string | null;
  workshop?: string; address?: string;
};

/** One installer from our own list (Operations → Installers). */
export type ListedInstaller = { _id: string; name: string; phone?: string; address?: string; city?: string; state?: string };

export type Wording = { subject: string; body: string };
export type Wordings = { first: Wording; changed: Wording };
/** The installation-date email: its wording and the {words} we fill in. Admin only. */
export type CustomerMessage = {
  on: boolean; rev: number; updatedByName: string; updatedAt: string | null;
  words: { key: string; label: string; sample: string; must: boolean }[];
  wording: Wordings; standard: Wordings;
};

type Answer = { installer: OrderInstaller };
const base = '/staff/order-installers';
const at = (orderId: string) => `${base}/${encodeURIComponent(orderId)}`;

export type StepInput = Record<string, string | Record<string, string>>;

/** One step. Photos go as a multipart form, which the JSON client cannot send. */
async function step(orderId: string, name: StepName, body: StepInput & { requestId: string }, rev: number, photos: File[] = []): Promise<Answer> {
  const url = `${at(orderId)}/journey/${name}`;
  if (!photos.length) return apiClient.post<Answer>(url, { ...body, rev });
  const form = new FormData();
  Object.entries({ ...body, rev: String(rev) }).forEach(([k, v]) => form.append(k, typeof v === 'string' ? v : JSON.stringify(v)));
  photos.forEach((p) => form.append('photo', p));
  await tokenManager.ensureCsrfToken();
  const headers = tokenManager.getHeaders() as Record<string, string>;
  delete headers['Content-Type']; // the browser sets the multipart boundary
  const res = await fetch(`/api/v1${url}`, { method: 'POST', body: form, headers, credentials: 'include' });
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(answer?.message || 'The photos could not be sent.'), { rawData: answer });
  return answer as Answer;
}

export const orderInstallerApi = {
  step,
  photoUrl: (orderId: string, photoId: string) => `/api/v1${at(orderId)}/journey/photos/${encodeURIComponent(photoId)}`,
  get: (orderId: string) => apiClient.get<Answer>(at(orderId)),
  mark: (orderId: string, note: string) => apiClient.post<Answer>(at(orderId), { note }),
  editNote: (orderId: string, rev: number, note: string) => apiClient.put<Answer>(`${at(orderId)}/note`, { note, rev }),
  remove: (orderId: string, rev: number, reason: string) => apiClient.post<Answer>(`${at(orderId)}/remove`, { rev, reason }),
  record: (orderId: string, rev: number, details: DetailsInput) => apiClient.put<Answer>(`${at(orderId)}/details`, { ...details, rev }),
  list: (params: Record<string, string>) => apiClient.get<InstallerRequestPage>(`${base}?${new URLSearchParams(params)}`),
  message: () => apiClient.get<{ message: CustomerMessage }>(`${base}/message`),
  saveMessage: (rev: number, wording: Wordings) => apiClient.put<{ message: CustomerMessage }>(`${base}/message`, { rev, wording }),
  searchListed: (q: string) => apiClient.get<{ items: ListedInstaller[] }>(`/installers/admin?${new URLSearchParams({ status: 'all', limit: '8', q })}`),
};

/** +919847012345 → 98470 12345, the way staff read a number out. */
export const readablePhone = (phone: string) => phone.replace(/^\+91(\d{5})(\d{5})$/, '$1 $2');

/** "2026-12-03" as a date, without shifting a day across time zones. */
export const dayText = (ymd: string) => formatDateIST(`${ymd}T12:00:00+05:30`);
