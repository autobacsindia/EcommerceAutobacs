/**
 * The GTM (sales team) pages RV web has under /team — the same endpoints:
 *
 *   Daily target   GET  /staff/sales-activity/me                    my follow-ups today, streak, last 7 days
 *                  POST /staff/sales-activity/calls { source, id }  the Call button was pressed (counted on the server)
 *   Team report    GET  /staff/sales-activity/team?from=&to=        each person's counts (admin + GTM head)
 *                  GET  /staff/sales-activity/target                the daily targets
 *                  PUT  /staff/sales-activity/target { field: n }   admin only
 *                  GET  /staff/gtm-metrics?days=7|30|90             reply time + closing rate (admin + GTM head)
 *   Calls          GET  /staff/calls/summary · /staff/calls/people · /staff/calls?view=&status=&agent=&cursor=
 *                  POST /staff/calls/:id/called-back
 *   Rescue         GET  /staff/checkout-rescue?cursor=
 *                  GET  /staff/checkout-rescue/:leadId/quote        today's price (the server's)
 *                  POST /staff/checkout-rescue/:leadId/send { expectedTotal }   refused if the price moved
 *   Coupons        GET  /staff/sales-coupons?cursor=  ·  POST /staff/sales-coupons
 *
 * The server decides who may see and do each (salesActivityService, gtmMetricsService,
 * callLogService, checkoutRescueService, salesCouponService). Money shown is the
 * server's; the phone never prices anything.
 */
import type { Http } from './http';
import type { CallListOpts, CallPage, CallPersonChoice, CallRow, CallSummary } from '../lib/calls';
import { callListPath } from '../lib/calls';
import type { GtmMetrics, MyDay, TargetField, TargetSetting, TeamActivity } from '../lib/salesActivity';
import type { RescuePage, RescueQuote, RescueSendResult } from '../lib/followUps';
import type { NewSalesCoupon, SalesCoupon, SalesCouponPage } from '../lib/salesCoupons';

export type { CallPage, CallRow, CallSummary, CallPersonChoice } from '../lib/calls';
export type { GtmMetrics, MyDay, TargetSetting, TeamActivity } from '../lib/salesActivity';
export type { RescuePage, RescueQuote, RescueRow, RescueSendResult } from '../lib/followUps';
export type { SalesCoupon, SalesCouponPage } from '../lib/salesCoupons';

export type CallTapSource = 'lead' | 'meta_lead' | 'whatsapp';

export interface GtmApi {
  myDay(): Promise<MyDay>;
  noteCallTap(source: CallTapSource, id: string): Promise<void>;
  teamActivity(from: string, to: string): Promise<TeamActivity>;
  target(): Promise<TargetSetting>;
  setTarget(field: TargetField, value: number): Promise<TargetSetting>;
  metrics(days: 7 | 30 | 90): Promise<GtmMetrics>;

  callSummary(): Promise<CallSummary>;
  callPeople(): Promise<CallPersonChoice[]>;
  calls(opts: CallListOpts, seesAll: boolean): Promise<CallPage>;
  calledBack(id: string): Promise<CallRow>;

  rescueList(cursor?: string | null): Promise<RescuePage>;
  rescueQuote(leadId: string): Promise<RescueQuote>;
  rescueSend(leadId: string, expectedTotal: number): Promise<RescueSendResult>;

  coupons(cursor?: string | null): Promise<SalesCouponPage>;
  makeCoupon(body: NewSalesCoupon): Promise<SalesCoupon>;
}

const enc = encodeURIComponent;

export function createGtmApi(http: Http): GtmApi {
  const A = '/staff/sales-activity';
  const R = '/staff/checkout-rescue';
  return {
    myDay: () => http.get<MyDay>(`${A}/me`),
    noteCallTap: async (source, id) => { await http.post(`${A}/calls`, { source, id }); },
    teamActivity: (from, to) => http.get<TeamActivity>(`${A}/team?${new URLSearchParams({ from, to })}`),
    target: async () => (await http.get<{ target: TargetSetting }>(`${A}/target`)).target,
    setTarget: async (field, value) => (await http.put<{ target: TargetSetting }>(`${A}/target`, { [field]: value })).target,
    metrics: (days) => http.get<GtmMetrics>(`/staff/gtm-metrics?days=${days}`),

    callSummary: () => http.get<CallSummary>('/staff/calls/summary'),
    callPeople: async () => (await http.get<{ people: CallPersonChoice[] }>('/staff/calls/people')).people,
    calls: (opts, seesAll) => http.get<CallPage>(callListPath(opts, seesAll)),
    calledBack: async (id) => (await http.post<{ call: CallRow }>(`/staff/calls/${enc(id)}/called-back`, {})).call,

    rescueList: (cursor) => http.get<RescuePage>(`${R}${cursor ? `?cursor=${enc(cursor)}` : ''}`),
    rescueQuote: (leadId) => http.get<RescueQuote>(`${R}/${enc(leadId)}/quote`),
    rescueSend: (leadId, expectedTotal) => http.post<RescueSendResult>(`${R}/${enc(leadId)}/send`, { expectedTotal }),

    coupons: (cursor) => http.get<SalesCouponPage>(`/staff/sales-coupons${cursor ? `?cursor=${enc(cursor)}` : ''}`),
    makeCoupon: async (body) => (await http.post<{ coupon: SalesCoupon }>('/staff/sales-coupons', body)).coupon,
  };
}
