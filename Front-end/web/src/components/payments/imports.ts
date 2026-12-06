import apiClient from '@/lib/api-client';
import { postForm } from './api';

/**
 * The import tracker for an overseas purchase (backend: services/importShipmentService.js).
 * Never money and never an order status: where the goods are, between the supplier
 * and our storage / the customer.
 */

export type ImportStage =
  | 'purchased' | 'export_clearance' | 'departed' | 'in_transit' | 'arrived_india' | 'customs'
  | 'in_storage' | 'dispatched' | 'delivered';

export const IMPORT_STAGES: { value: ImportStage; label: string }[] = [
  { value: 'purchased', label: 'Purchased from supplier' },
  { value: 'export_clearance', label: 'Export clearance' },
  { value: 'departed', label: 'Departed' },
  { value: 'in_transit', label: 'In transit' },
  { value: 'arrived_india', label: 'Arrived in India' },
  { value: 'customs', label: 'Indian customs clearance' },
  { value: 'in_storage', label: 'At our storage' },
  { value: 'dispatched', label: 'Dispatched' },
  { value: 'delivered', label: 'Delivered' },
];
export const stageLabel = (s: string) => IMPORT_STAGES.find((x) => x.value === s)?.label ?? s;

export type ImportMode = 'air' | 'sea' | '';

/** The badge a payment request row carries (null: not an import). */
export type ImportSummary = { id: string; stage: ImportStage; stageLabel: string; mode: ImportMode; destination: '' | 'storage' | 'customer' };

export type ImportHistory = {
  id: string; stage: ImportStage; stageLabel: string; from: string; at: string; byName: string; role: string; note: string;
  source: 'manual' | 'correction' | 'order' | 'details' | 'start';
  file: { id: string; name: string; contentType: string } | null;
};

export type ImportShipment = {
  id: string; requestId: string; number: string;
  order: { id: string; number: string } | null;
  itemNames: string[];
  mode: ImportMode; trackingNumber: string; carrier: string;
  stage: ImportStage; stageLabel: string; stageAt: string;
  destination: '' | 'storage' | 'customer';
  /** Dispatched / delivered come from the order's own parcels. */
  followsOrder: boolean;
  rev: number;
  history: ImportHistory[];
  /** Where this viewer may move it next (empty for view-only teams). */
  nextStages: ImportStage[];
  can: { update: boolean; correct: boolean };
  createdAt: string;
};

export const importKeys = {
  all: ['import-shipments'] as const,
  list: (filters: Record<string, string>) => [...importKeys.all, 'list', filters] as const,
  one: (id: string) => [...importKeys.all, 'one', id] as const,
  forOrder: (orderId: string) => [...importKeys.all, 'order', orderId] as const,
};

/** The teams that may see trackers (the server decides; this only hides dead buttons). */
export const IMPORT_VIEW_TEAMS = ['procurement', 'accounts', 'operations', 'sales'];

export const listImports = (params: Record<string, string>, cursor?: string) => {
  const qs = new URLSearchParams({ ...params, ...(cursor ? { cursor } : {}) }).toString();
  return apiClient.get<{ shipments: Omit<ImportShipment, 'history'>[]; nextCursor: string | null }>(`/import-shipments${qs ? `?${qs}` : ''}`);
};
export const getImport = (id: string) => apiClient.get<{ shipment: ImportShipment }>(`/import-shipments/${encodeURIComponent(id)}`);
export const importsForOrder = (orderId: string) =>
  apiClient.get<{ shipments: ImportShipment[] }>(`/import-shipments/order/${encodeURIComponent(orderId)}`);
export const startImport = (requestId: string, body: { mode?: ImportMode; trackingNumber?: string; carrier?: string; note?: string } = {}) =>
  apiClient.post<{ shipment: ImportShipment }>('/import-shipments', { requestId, ...body });
export const correctImport = (id: string, body: { stage: ImportStage; reason: string; rev: number }) =>
  apiClient.post<{ shipment: ImportShipment }>(`/import-shipments/${encodeURIComponent(id)}/correct`, body);
export const updateImport = (id: string, body: { mode?: ImportMode; trackingNumber?: string; carrier?: string; rev: number }) =>
  apiClient.put<{ shipment: ImportShipment }>(`/import-shipments/${encodeURIComponent(id)}`, body);

/** Move forward, with an optional note, file and mode / tracking (multipart: the file). */
export function moveImport(id: string, fields: { stage: ImportStage; rev: number; note?: string; mode?: ImportMode; trackingNumber?: string; carrier?: string }, file?: File | null) {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== '') form.append(k, String(v));
  if (file) form.append('file', file);
  return postForm<{ shipment: ImportShipment }>(`/import-shipments/${encodeURIComponent(id)}/stage`, form);
}

export const importFileHref = (id: string, fileId: string) =>
  `/api/v1/import-shipments/${encodeURIComponent(id)}/files/${encodeURIComponent(fileId)}`;

/** Badge colours: travelling (blue), customs (amber), here (green). */
export const STAGE_TONE: Record<ImportStage, string> = {
  purchased: 'bg-slate-100 text-slate-800',
  export_clearance: 'bg-slate-100 text-slate-800',
  departed: 'bg-sky-100 text-sky-800',
  in_transit: 'bg-sky-100 text-sky-800',
  arrived_india: 'bg-indigo-100 text-indigo-800',
  customs: 'bg-amber-100 text-amber-900',
  in_storage: 'bg-teal-100 text-teal-800',
  dispatched: 'bg-emerald-100 text-emerald-800',
  delivered: 'bg-emerald-200 text-emerald-900',
};
