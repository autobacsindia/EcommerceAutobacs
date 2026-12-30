/**
 * Working the marketing Leads sheet (RV web admin/leads). Marketing team + admin
 * (server adminOrMarketing). The list itself is marketingApi.leads.
 *   GET   /leads/stats · /leads/reps · /leads/:id
 *   POST  /leads/:id/claim { repId }      409 when someone else has it
 *   POST  /leads/:id/release {} · /leads/:id/assign { repId }
 *   PATCH /leads/:id/status { status, repId }
 *   POST  /leads/:id/activity { type, notes, repId }    no repeat guard: go through lib/sendOnce
 *   POST  /leads/bulk/claim { leadIds, repId } · /leads/bulk/status { leadIds, status }   200 at most
 * An owner is a name on the sales list (GET /leads/reps), not the person signed in.
 */
import type { ContactType, LeadOrder, LeadStatusValue, Rep, SiteLead } from '../lib/siteLeads';
import { nextStatuses } from '../lib/siteLeads';
import { ApiError, type Http } from './http';

export type LeadStats = { byStatus?: Record<string, number>; unassigned?: number; total?: number; followUpDue?: number; nurture?: number };
/** A sale made in the store or by phone (server customerPastSales). */
export type LeadPastSale = { id: string; saleDate: string; invoiceNo?: string; items?: { name: string; quantity: number }[]; totalAmount: number; soldBy?: string };
export type SiteLeadDetail = { lead: SiteLead; orderHistory: LeadOrder[]; pastSales: LeadPastSale[] };
export type BulkClaim = { claimed?: string[]; skipped?: string[] };
export type BulkStatus = { successful?: string[]; failed?: string[]; blocked?: string[] };

export interface SiteLeadsApi {
  stats(): Promise<LeadStats>;
  reps(): Promise<Rep[]>;
  lead(id: string): Promise<SiteLeadDetail>;
  claim(id: string, repId: string): Promise<void>;
  release(id: string): Promise<void>;
  assign(id: string, repId: string): Promise<void>;
  setStatus(id: string, status: LeadStatusValue, repId?: string): Promise<void>;
  logContact(id: string, input: { type: ContactType; notes: string; repId?: string }): Promise<void>;
  bulkClaim(leadIds: string[], repId: string): Promise<BulkClaim>;
  bulkStatus(leadIds: string[], status: LeadStatusValue): Promise<BulkStatus>;
}

const one = (id: string) => `/leads/${encodeURIComponent(id)}`;

export function createSiteLeadsApi(http: Http): SiteLeadsApi {
  return {
    stats: async () => (await http.get<{ stats?: LeadStats }>('/leads/stats')).stats ?? {},
    reps: async () => (await http.get<{ reps?: Rep[] }>('/leads/reps')).reps ?? [],
    async lead(id) {
      const r = await http.get<Partial<SiteLeadDetail> & { lead: SiteLead }>(one(id));
      return { lead: r.lead, orderHistory: r.orderHistory ?? [], pastSales: r.pastSales ?? [] };
    },
    async claim(id, repId) { await http.post(`${one(id)}/claim`, { repId }); },
    async release(id) { await http.post(`${one(id)}/release`, {}); },
    async assign(id, repId) { await http.post(`${one(id)}/assign`, { repId }); },
    async setStatus(id, status, repId) { await http.patch(`${one(id)}/status`, { status, repId }); },
    async logContact(id, { type, notes, repId }) { await http.post(`${one(id)}/activity`, { type, notes: notes.trim(), repId }); },
    bulkClaim: async (leadIds, repId) => (await http.post<{ results?: BulkClaim }>('/leads/bulk/claim', { leadIds, repId })).results ?? {},
    bulkStatus: async (leadIds, status) => (await http.post<{ results?: BulkStatus }>('/leads/bulk/status', { leadIds, status })).results ?? {},
  };
}

/** Demo: works on the same rows as the demo list, in memory. */
export function createMockSiteLeadsApi(rows: SiteLead[]): SiteLeadsApi {
  const wait = () => new Promise((r) => setTimeout(r, 250));
  const reps: Rep[] = [{ _id: 'r1', name: 'Anoop', isActive: true }, { _id: 'r2', name: 'Divya', isActive: true }];
  const find = (id: string) => {
    const l = rows.find((x) => x._id === id);
    if (!l) throw new ApiError('Lead not found', 404);
    return l;
  };
  const log = (l: SiteLead, type: string, notes?: string) => { l.activities = [...(l.activities ?? []), { _id: `ac${Date.now()}`, type, notes, at: new Date().toISOString(), rep: l.assignedRep }]; };
  const own = (l: SiteLead, repId: string, type: string) => { l.assignedRep = reps.find((r) => r._id === repId) ?? null; log(l, type); };
  const step = (l: SiteLead, status: LeadStatusValue) => { l.status = status; if (status === 'contacted') l.lastContactedAt = new Date().toISOString(); log(l, 'status_change', status); };
  return {
    async stats() {
      await wait();
      return { total: rows.length, unassigned: rows.filter((l) => !l.assignedRep).length, followUpDue: rows.filter((l) => l.nextFollowUpAt && Date.parse(l.nextFollowUpAt) <= Date.now()).length, nurture: 0 };
    },
    async reps() { await wait(); return reps; },
    async lead(id) {
      await wait();
      const lead = JSON.parse(JSON.stringify(find(id))) as SiteLead;
      return { lead, orderHistory: lead.hasPurchased ? [{ _id: 'or2', orderNumber: 'AB-10230', totalAmount: 52000, status: 'shipped', paymentStatus: 'paid', createdAt: lead.createdAt }] : [], pastSales: [] };
    },
    async claim(id, repId) { await wait(); const l = find(id); if (l.assignedRep) throw new ApiError('Lead is already claimed by another rep', 409); own(l, repId, 'claim'); },
    async release(id) { await wait(); const l = find(id); l.assignedRep = null; log(l, 'assignment', 'Back in the pool'); },
    async assign(id, repId) { await wait(); own(find(id), repId, 'assignment'); },
    async setStatus(id, status) {
      await wait();
      const l = find(id);
      if (!nextStatuses(l.status).includes(status)) throw new ApiError('That status change is not allowed.', 400);
      step(l, status);
    },
    async logContact(id, { type, notes }) { await wait(); const l = find(id); if (type !== 'note' && l.status === 'new') l.status = 'contacted'; log(l, type, notes.trim()); },
    async bulkClaim(ids, repId) {
      await wait();
      const claimed = ids.filter((id) => !find(id).assignedRep);
      claimed.forEach((id) => own(find(id), repId, 'claim'));
      return { claimed, skipped: ids.filter((id) => !claimed.includes(id)) };
    },
    async bulkStatus(ids, status) {
      await wait();
      const successful = ids.filter((id) => nextStatuses(find(id).status).includes(status));
      successful.forEach((id) => step(find(id), status));
      return { successful, blocked: ids.filter((id) => !successful.includes(id)), failed: [] };
    },
  };
}
