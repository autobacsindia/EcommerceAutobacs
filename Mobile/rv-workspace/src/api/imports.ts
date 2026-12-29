/**
 * Where an overseas purchase is (RV web components/payments/imports.ts). Never money, never an order status.
 *   GET  /import-shipments?stage=&mode=&cursor= · /:id
 *   POST /import-shipments { requestId, mode, trackingNumber, carrier }      procurement, admin; the same payment gives the same tracker
 *   POST /:id/stage (multipart: stage, rev, note, mode, file) · /:id/correct { stage, reason, rev }
 *   PUT  /:id { mode, trackingNumber, carrier, rev }
 * Which stages it may move to is the server's `nextStages`.
 */
import type { Http } from './http';
import { formOf } from './payDesk';
import { withQuery } from './query';
import type { Frame } from './types';

export const IMPORT_STAGES = [
  { value: 'purchased', label: 'Purchased from supplier' }, { value: 'export_clearance', label: 'Export clearance' }, { value: 'departed', label: 'Departed' }, { value: 'in_transit', label: 'In transit' },
  { value: 'arrived_india', label: 'Arrived in India' }, { value: 'customs', label: 'Indian customs clearance' }, { value: 'in_storage', label: 'At our storage' }, { value: 'dispatched', label: 'Dispatched' }, { value: 'delivered', label: 'Delivered' },
] as const;
export type ImportStage = (typeof IMPORT_STAGES)[number]['value'];
export type ImportMode = '' | 'air' | 'sea';
export const IMPORT_MODES = [{ value: 'air', label: 'Air' }, { value: 'sea', label: 'Sea' }] as const;
export const stageLabel = (s: string) => IMPORT_STAGES.find((x) => x.value === s)?.label ?? s;

export type ImportSummary = { id: string; stage: ImportStage; stageLabel: string; mode: ImportMode };
export type ImportRow = ImportSummary & {
  requestId: string; number: string; order: { id: string; number: string } | null; itemNames: string[]; trackingNumber: string; carrier: string; stageAt: string; destination: '' | 'storage' | 'customer';
  /** Dispatched and delivered come from the order's own parcels. */
  followsOrder: boolean; rev: number; nextStages: ImportStage[]; can: { update: boolean; correct: boolean };
};
export type ImportShipment = ImportRow & {
  history: { id: string; stage: ImportStage; stageLabel: string; from: string; at: string; byName: string; note: string; source: 'manual' | 'correction' | 'order' | 'details' | 'start'; file: { id: string; name: string; contentType: string } | null }[];
};
export type ImportPage = { shipments: ImportRow[]; nextCursor: string | null };
export type ImportDetails = { mode: ImportMode; trackingNumber: string; carrier: string };

/** From "Departed" on, the server wants to know whether it is by air or sea. */
export const needsMode = (s: Pick<ImportRow, 'mode'>, to: ImportStage | '') => !!to && !s.mode && IMPORT_STAGES.findIndex((x) => x.value === to) >= 2;
export const moveFields = (s: Pick<ImportRow, 'rev' | 'mode'>, to: ImportStage, note: string, mode: ImportMode): [string, string][] => [
  ['stage', to], ['rev', String(s.rev)], ...(note ? [['note', note]] : []) as [string, string][], ...(needsMode(s, to) && mode ? [['mode', mode]] : []) as [string, string][],
];
export const correctable = (s: Pick<ImportRow, 'stage' | 'followsOrder'>) =>
  IMPORT_STAGES.filter((x) => x.value !== s.stage && !(s.followsOrder && (x.value === 'dispatched' || x.value === 'delivered')));
/** RV web offers "Track as import" on a live supplier or procurement payment. */
export const importable = (r: { kind: string; team?: string; status: string; viewOnly?: boolean }) =>
  !r.viewOnly && (r.kind === 'supplier' || r.team === 'procurement') && r.status !== 'cancelled' && r.status !== 'declined';
/** Procurement, accounts, operations, GTM and the admin (the server decides; this only hides a dead menu row). */
export const maySeeImports = (a: { supplierCredit: boolean; bankTransfers: boolean; workQueues: readonly string[] }) => a.supplierCredit || a.bankTransfers || a.workQueues.includes('deliveries');

export interface ImportsApi {
  list(stage: string, mode: string, cursor: string | null): Promise<ImportPage>;
  get(id: string): Promise<ImportShipment>;
  start(requestId: string, d: ImportDetails): Promise<ImportShipment>;
  move(id: string, fields: [string, string][], file: Frame[]): Promise<ImportShipment>;
  correct(s: Pick<ImportRow, 'id' | 'rev'>, stage: ImportStage, reason: string): Promise<ImportShipment>;
  update(s: Pick<ImportRow, 'id' | 'rev'>, d: ImportDetails): Promise<ImportShipment>;
}
const BASE = '/import-shipments';
const enc = encodeURIComponent;
export const importFile = (id: string, fileId: string) => `/api/v1${BASE}/${enc(id)}/files/${enc(fileId)}`;
export function createImportsApi({ http, isWeb }: { http: Http; isWeb: boolean }): ImportsApi {
  const one = async (p: Promise<{ shipment: ImportShipment }>) => (await p).shipment;
  return {
    list: (stage, mode, cursor) => http.get<ImportPage>(withQuery(BASE, { stage, mode, cursor })),
    get: (id) => one(http.get(`${BASE}/${enc(id)}`)),
    start: (requestId, d) => one(http.post(BASE, { requestId, ...d })),
    move: async (id, fields, file) => one(http.upload(`${BASE}/${enc(id)}/stage`, await formOf(fields, { file }, isWeb))),
    correct: (s, stage, reason) => one(http.post(`${BASE}/${enc(s.id)}/correct`, { stage, reason, rev: s.rev })),
    update: (s, d) => one(http.put(`${BASE}/${enc(s.id)}`, { ...d, rev: s.rev })),
  };
}

/** Demo mode: one shipment in memory. */
export function createMockImportsApi(): ImportsApi {
  let s: ImportShipment = {
    id: 'imp-1', requestId: 'pr-1', number: 'PR-2026-0410', stage: 'departed', stageLabel: 'Departed', mode: 'sea', order: null, itemNames: ['Demo body kit'], trackingNumber: 'BL-7781', carrier: 'Demo Line', stageAt: '2026-12-20T06:00:00Z',
    destination: '', followsOrder: false, rev: 1, nextStages: ['in_transit'], can: { update: true, correct: true }, history: [],
  };
  const to = (stage: ImportStage, note: string, source: 'manual' | 'correction') => {
    const next = IMPORT_STAGES[IMPORT_STAGES.findIndex((x) => x.value === stage) + 1];
    s = { ...s, stage, stageLabel: stageLabel(stage), rev: s.rev + 1, nextStages: next ? [next.value] : [], history: [...s.history, { id: `h${s.rev}`, stage, stageLabel: stageLabel(stage), from: s.stage, at: new Date().toISOString(), byName: 'Demo Staff', note, source, file: null }] };
    return s;
  };
  return {
    async list(stage, mode) { return { shipments: (!stage || stage === s.stage) && (!mode || mode === s.mode) ? [s] : [], nextCursor: null }; },
    async get() { return s; },
    async start(_id, d) { s = { ...s, ...d }; return s; },
    async move(_id, fields) { const f = Object.fromEntries(fields); return to(f.stage as ImportStage, f.note ?? '', 'manual'); },
    async correct(_s, stage, reason) { return to(stage, reason, 'correction'); },
    async update(_s, d) { s = { ...s, ...d, rev: s.rev + 1 }; return s; },
  };
}
