/**
 * The GTM (sales team) pages RV web has under /team — the same endpoints:
 *
 *   Daily target   GET  /staff/sales-activity/me                    my follow-ups today, streak, last 7 days
 *                  POST /staff/sales-activity/calls { source, id }  the Call button was pressed (counted on the server)
 *   Month          GET  /staff/sales-activity/month                 the team's month against its target, and my own sales
 *   Team report    GET  /staff/sales-activity/team?from=&to=        each person's counts (admin + GTM head)
 *                  GET  /staff/sales-activity/target                the daily targets
 *                  PUT  /staff/sales-activity/target { field: n }   admin only
 *                  GET  /staff/gtm-metrics?days=7|30|90             reply time + closing rate (admin + GTM head)
 *   Calls          GET  /staff/calls/summary · /staff/calls/people · /staff/calls?view=&status=&agent=&cursor=
 *                  POST /staff/calls/:id/called-back { result }
 *                  GET  /staff/calls/live  ·  GET / PUT /staff/calls/availability { status, minutes? }
 *   Rescue         GET  /staff/checkout-rescue?cursor=
 *                  GET  /staff/checkout-rescue/:leadId/quote        today's price (the server's)
 *                  POST /staff/checkout-rescue/:leadId/send { expectedTotal }   refused if the price moved
 *   Coupons        GET  /staff/sales-coupons?cursor=  ·  POST /staff/sales-coupons  ·  POST /:id/share { channel }
 *   WhatsApp chats GET  /staff/whatsapp-chats/summary · /staff/whatsapp-chats?filter=&q=&cursor= · /:phone
 *                  GET  /staff/whatsapp-chats/people · /templates[?fresh=1]
 *                  POST /:phone/pause|resume · /:phone/hide|unhide · /:phone/owner { userId }
 *                  POST /:phone/reply { text } | { template, params }, clientKey   (a real customer message)
 *                  POST /:phone/reply-photo  multipart photo, caption?, clientKey  (a real customer message)
 *                  POST /:phone/messages/:id/translate · /:phone/translate-reply { text, language } (sends nothing)
 *                  GET  /:phone/messages/:id/media   (photos, with the Bearer header)
 *   Instagram      GET  /staff/instagram-chats/summary · /people · /:id
 *                  POST /:id/pause|resume|hide|unhide · /:id/owner { userId }
 *                  POST /:id/reply { text, clientKey }   (a real customer message)
 *   Sales inbox    GET  /staff/sales-inbox?tab=&view=&q=&cursor= · /counts · /reviews?cursor=
 *                  POST /staff/sales-inbox/reviews/:orderId/asked { via }
 *                  GET/POST /staff/sales-inbox/reviews/:orderId/whatsapp · GET …/reviews/stats
 *
 * The server decides who may see and do each (salesActivityService, gtmMetricsService,
 * callLogService, checkoutRescueService, salesCouponService). Money shown is the
 * server's; the phone never prices anything.
 */
import { REVIEW_STATS_PATH, reviewWhatsAppPath, type ReviewAskStats, type ReviewSendResult, type ReviewWhatsApp } from '../lib/reviewWhatsApp';
import type { Http } from './http';
import type { Frame } from './types';
import { fileUrl, withPhoto } from './tasks';
import {
  CHATS, chatListPath, chatPath, mediaPath,
  type ChatDetail, type ChatFilter, type ChatPage, type ChatPerson, type ChatSummary, type SendResult, type TemplateList, type TranslateResult,
} from '../lib/whatsapp';
import { DMS, dmPath, type DmSendResult, type InstagramChat, type InstagramSummary } from '../lib/instagram';
import {
  inboxListPath, reviewAskedPath, reviewListPath,
  type InboxCounts, type InboxPage, type InboxTab, type InboxView, type LastAsk, type ReviewPage,
} from '../lib/salesInbox';
import type { AvailabilityBoard, AvailabilityStatus, LiveCall } from '../lib/callAvailability';
import type { CallListOpts, CallPage, CallPersonChoice, CallRow, CallSummary } from '../lib/calls';
import { callListPath } from '../lib/calls';
import { recordingPath } from '../lib/recording';
import type { GtmMetrics, OnCallSetting, MyDay, SalesMonth, TargetField, TargetSetting, TeamActivity } from '../lib/salesActivity';
import type { RescuePage, RescueQuote, RescueSendResult } from '../lib/followUps';
import type { NewSalesCoupon, SalesCoupon, SalesCouponPage, ShareChannel } from '../lib/salesCoupons';

export type { CallPage, CallRow, CallSummary, CallPersonChoice } from '../lib/calls';
export type { GtmMetrics, MyDay, TargetSetting, TeamActivity } from '../lib/salesActivity';
export type { RescuePage, RescueQuote, RescueRow, RescueSendResult } from '../lib/followUps';
export type { SalesCoupon, SalesCouponPage } from '../lib/salesCoupons';

export type { ChatDetail, ChatMessage, ChatPage, ChatPerson, ChatRow, ChatSummary, SendResult, TemplateList } from '../lib/whatsapp';
export type { InboxCounts, InboxRow, ReviewRow as InboxReviewRow } from '../lib/salesInbox';

export type CallTapSource = 'lead' | 'meta_lead' | 'whatsapp';

export interface GtmApi {
  myDay(): Promise<MyDay>;
  salesMonth(): Promise<SalesMonth>;
  noteCallTap(source: CallTapSource, id: string): Promise<void>;
  teamActivity(from: string, to: string): Promise<TeamActivity>;
  target(): Promise<TargetSetting>;
  setTarget(field: TargetField, value: number): Promise<TargetSetting>;
  metrics(days: 7 | 30 | 90): Promise<GtmMetrics>;
  onCall(): Promise<OnCallSetting>;
  /** '' = nobody picked: the GTM head gets after-hours leads. */
  setOnCall(userId: string): Promise<OnCallSetting>;

  callSummary(): Promise<CallSummary>;
  callPeople(): Promise<CallPersonChoice[]>;
  /** Calls ringing now, and who in sales can take one. */
  liveCalls(): Promise<LiveCall[]>;
  availability(): Promise<AvailabilityBoard>;
  setAvailability(status: AvailabilityStatus, minutes?: number): Promise<void>;
  calls(opts: CallListOpts, seesAll: boolean): Promise<CallPage>;
  calledBack(id: string, result: 'answered' | 'no_answer'): Promise<CallRow>;
  /** The recording's address and the sign-in header (never in the address). */
  recordingSource(id: string): Promise<{ uri: string; headers: Record<string, string> }>;

  rescueList(cursor?: string | null): Promise<RescuePage>;
  rescueQuote(leadId: string): Promise<RescueQuote>;
  rescueSend(leadId: string, expectedTotal: number): Promise<RescueSendResult>;

  coupons(cursor?: string | null): Promise<SalesCouponPage>;
  makeCoupon(body: NewSalesCoupon): Promise<SalesCoupon>;
  /** A note in the coupon's history: how it was sent. */
  shareCoupon(id: string, channel: ShareChannel): Promise<void>;

  chatSummary(): Promise<ChatSummary>;
  chats(o: { filter: ChatFilter; q: string; cursor?: string | null }): Promise<ChatPage>;
  chat(phone: string): Promise<ChatDetail>;
  chatPeople(): Promise<ChatPerson[]>;
  pauseChat(phone: string, action: 'pause' | 'resume'): Promise<ChatDetail>;
  hideChat(phone: string, action: 'hide' | 'unhide'): Promise<ChatDetail>;
  moveChat(phone: string, userId: string): Promise<ChatDetail>;
  templates(fresh?: boolean): Promise<TemplateList>;
  /** A REAL WhatsApp message to the customer. `clientKey`: one per message, so a retry sends once. */
  sendReply(phone: string, body: { text: string } | { template: string; params: string[] }, clientKey: string): Promise<SendResult>;
  /** A REAL WhatsApp photo to the customer (JPEG/PNG, 5 MB at most). */
  sendPhoto(phone: string, photo: Frame, caption: string, clientKey: string): Promise<SendResult>;
  translateMessage(phone: string, messageId: string): Promise<TranslateResult>;
  /** The reply in the customer's language, for the salesperson to check. Sends NOTHING. */
  translateReply(phone: string, text: string, language: string): Promise<{ text: string; language: string }>;
  /** The photo on a message, with this person's sign-in (never a public link). */
  mediaSource(phone: string, messageId: string): Promise<{ uri: string; headers: Record<string, string> }>;

  dmSummary(): Promise<InstagramSummary>;
  dmPeople(): Promise<ChatPerson[]>;
  dm(id: string): Promise<InstagramChat>;
  dmAction(id: string, action: 'pause' | 'resume' | 'hide' | 'unhide'): Promise<InstagramChat>;
  moveDm(id: string, userId: string): Promise<InstagramChat>;
  /** A REAL Instagram message to the customer. `clientKey`: one per message, so a retry sends once. */
  sendDm(id: string, text: string, clientKey: string): Promise<DmSendResult>;

  inboxCounts(): Promise<InboxCounts>;
  inbox(o: { tab: InboxTab; view: InboxView; q: string; cursor?: string | null }): Promise<InboxPage>;
  reviews(cursor?: string | null): Promise<ReviewPage>;
  reviewAsked(orderId: string, via: 'call' | 'whatsapp'): Promise<{ lastAsk: LastAsk | null; counted: boolean }>;
  reviewStats(): Promise<ReviewAskStats>;
  reviewWhatsApp(orderId: string): Promise<ReviewWhatsApp>;
  /** A REAL WhatsApp message to the customer, once per order: the server answers 'already' to a second press. */
  sendReviewWhatsApp(orderId: string): Promise<ReviewSendResult>;
}

const enc = encodeURIComponent;

export function createGtmApi(http: Http, opts: { baseUrl?: string; isWeb?: boolean } = {}): GtmApi {
  const { baseUrl = '', isWeb = false } = opts;
  const chatDetail = async (p: Promise<{ chat: ChatDetail }>) => (await p).chat;
  const A = '/staff/sales-activity';
  const R = '/staff/checkout-rescue';
  return {
    myDay: () => http.get<MyDay>(`${A}/me`),
    salesMonth: () => http.get<SalesMonth>(`${A}/month`),
    noteCallTap: async (source, id) => { await http.post(`${A}/calls`, { source, id }); },
    teamActivity: (from, to) => http.get<TeamActivity>(`${A}/team?${new URLSearchParams({ from, to })}`),
    target: async () => (await http.get<{ target: TargetSetting }>(`${A}/target`)).target,
    setTarget: async (field, value) => (await http.put<{ target: TargetSetting }>(`${A}/target`, { [field]: value })).target,
    metrics: (days) => http.get<GtmMetrics>(`/staff/gtm-metrics?days=${days}`),

    onCall: async () => (await http.get<{ onCall: OnCallSetting }>(`${A}/on-call`)).onCall,
    setOnCall: async (userId) => (await http.put<{ onCall: OnCallSetting }>(`${A}/on-call`, { userId })).onCall,

    callSummary: () => http.get<CallSummary>('/staff/calls/summary'),
    callPeople: async () => (await http.get<{ people: CallPersonChoice[] }>('/staff/calls/people')).people,
    liveCalls: async () => (await http.get<{ calls: LiveCall[] }>('/staff/calls/live')).calls,
    availability: () => http.get<AvailabilityBoard>('/staff/calls/availability'),
    setAvailability: async (status, minutes) => { await http.put('/staff/calls/availability', { status, ...(minutes ? { minutes } : {}) }); },
    calls: (opts, seesAll) => http.get<CallPage>(callListPath(opts, seesAll)),
    calledBack: async (id, result) => (await http.post<{ call: CallRow }>(`/staff/calls/${enc(id)}/called-back`, { result })).call,
    recordingSource: async (id) => ({ uri: fileUrl(baseUrl, recordingPath(id)), headers: await http.authHeader() }),

    rescueList: (cursor) => http.get<RescuePage>(`${R}${cursor ? `?cursor=${enc(cursor)}` : ''}`),
    rescueQuote: (leadId) => http.get<RescueQuote>(`${R}/${enc(leadId)}/quote`),
    rescueSend: (leadId, expectedTotal) => http.post<RescueSendResult>(`${R}/${enc(leadId)}/send`, { expectedTotal }),

    coupons: (cursor) => http.get<SalesCouponPage>(`/staff/sales-coupons${cursor ? `?cursor=${enc(cursor)}` : ''}`),
    makeCoupon: async (body) => (await http.post<{ coupon: SalesCoupon }>('/staff/sales-coupons', body)).coupon,
    shareCoupon: async (id, channel) => { await http.post(`/staff/sales-coupons/${enc(id)}/share`, { channel }); },

    chatSummary: () => http.get<ChatSummary>(`${CHATS}/summary`),
    chats: (o) => http.get<ChatPage>(chatListPath(o)),
    chat: (phone) => chatDetail(http.get(chatPath(phone))),
    chatPeople: async () => (await http.get<{ people: ChatPerson[] }>(`${CHATS}/people`)).people,
    pauseChat: (phone, action) => chatDetail(http.post(`${chatPath(phone)}/${action}`, {})),
    hideChat: (phone, action) => chatDetail(http.post(`${chatPath(phone)}/${action}`, {})),
    moveChat: (phone, userId) => chatDetail(http.post(`${chatPath(phone)}/owner`, { userId })),
    templates: (fresh) => http.get<TemplateList>(`${CHATS}/templates${fresh ? '?fresh=1' : ''}`),
    sendReply: (phone, body, clientKey) => http.post<SendResult>(`${chatPath(phone)}/reply`, { ...body, clientKey }),
    async sendPhoto(phone, photo, caption, clientKey) {
      const f = new FormData();
      f.append('clientKey', clientKey);
      if (caption.trim()) f.append('caption', caption);
      await withPhoto(f, photo, isWeb, 'photo');
      return http.upload<SendResult>(`${chatPath(phone)}/reply-photo`, f);
    },
    translateMessage: (phone, messageId) => http.post<TranslateResult>(`${chatPath(phone)}/messages/${enc(messageId)}/translate`, {}),
    translateReply: (phone, text, language) => http.post<{ text: string; language: string }>(`${chatPath(phone)}/translate-reply`, { text, language }),
    mediaSource: async (phone, messageId) => ({ uri: fileUrl(baseUrl, mediaPath(phone, messageId)), headers: await http.authHeader() }),

    dmSummary: () => http.get<InstagramSummary>(`${DMS}/summary`),
    dmPeople: async () => (await http.get<{ people: ChatPerson[] }>(`${DMS}/people`)).people,
    dm: async (id) => (await http.get<{ chat: InstagramChat }>(dmPath(id))).chat,
    dmAction: async (id, action) => (await http.post<{ chat: InstagramChat }>(`${dmPath(id)}/${action}`, {})).chat,
    moveDm: async (id, userId) => (await http.post<{ chat: InstagramChat }>(`${dmPath(id)}/owner`, { userId })).chat,
    sendDm: (id, text, clientKey) => http.post<DmSendResult>(`${dmPath(id)}/reply`, { text, clientKey }),

    inboxCounts: () => http.get<InboxCounts>('/staff/sales-inbox/counts'),
    inbox: (o) => http.get<InboxPage>(inboxListPath(o)),
    reviews: (cursor) => http.get<ReviewPage>(reviewListPath(cursor)),
    reviewAsked: (orderId, via) => http.post<{ lastAsk: LastAsk | null; counted: boolean }>(reviewAskedPath(orderId), { via }),
    reviewStats: () => http.get<ReviewAskStats>(REVIEW_STATS_PATH),
    reviewWhatsApp: (orderId) => http.get<ReviewWhatsApp>(reviewWhatsAppPath(orderId)),
    sendReviewWhatsApp: (orderId) => http.post<ReviewSendResult>(reviewWhatsAppPath(orderId), {}),
  };
}
