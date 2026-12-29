/**
 * "Customer needs an installer" on an order — /staff/order-installers. The server
 * decides who may do what (`can`), so nothing here repeats those rules.
 */
import apiClient from '@/lib/api-client';

export type InstallerStatus = 'needed' | 'found' | 'done';

export type FoundInstaller = { installerId: string | null; name: string; phone: string; place: string; date: string };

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
};
export type InstallerRequestPage = { requests: InstallerRequestRow[]; nextCursor: string | null };

export type DetailsInput = {
  status: InstallerStatus; name: string; phone: string; place: string; date: string; note: string; installerId: string | null;
};

/** One installer from our own list (Operations → Installers). */
export type ListedInstaller = { _id: string; name: string; phone?: string; address?: string; city?: string; state?: string };

type Answer = { installer: OrderInstaller };
const base = '/staff/order-installers';
const at = (orderId: string) => `${base}/${encodeURIComponent(orderId)}`;

export const orderInstallerApi = {
  get: (orderId: string) => apiClient.get<Answer>(at(orderId)),
  mark: (orderId: string, note: string) => apiClient.post<Answer>(at(orderId), { note }),
  editNote: (orderId: string, rev: number, note: string) => apiClient.put<Answer>(`${at(orderId)}/note`, { note, rev }),
  remove: (orderId: string, rev: number, reason: string) => apiClient.post<Answer>(`${at(orderId)}/remove`, { rev, reason }),
  record: (orderId: string, rev: number, details: DetailsInput) => apiClient.put<Answer>(`${at(orderId)}/details`, { ...details, rev }),
  list: (params: Record<string, string>) => apiClient.get<InstallerRequestPage>(`${base}?${new URLSearchParams(params)}`),
  searchListed: (q: string) => apiClient.get<{ items: ListedInstaller[] }>(`/installers/admin?${new URLSearchParams({ status: 'all', limit: '8', q })}`),
};

/** +919847012345 → 98470 12345, the way staff read a number out. */
export const readablePhone = (phone: string) => phone.replace(/^\+91(\d{5})(\d{5})$/, '$1 $2');
