/**
 * The API the screens import. EXPO_PUBLIC_WS_MOCK=1 swaps in demo data (dev
 * previews only; the app shows a DEMO DATA ribbon). Builds never set it.
 */
import { Platform } from 'react-native';
import { createLeadsApi, type LeadsApi } from './leads';
import { createResolveApi, type ResolveApi } from './resolve';
import { createMockResolveApi } from './resolveMock';
import { createMockLeadsApi, createMockOrdersApi, createMockStaffApi } from './mock';
import { createOrdersApi, type OrdersApi } from './orders';
import { createStaffApi, type StaffApi } from './staff';
import { createTasksApi, type TasksApi } from './tasks';
import { createTaskToolsApi, type TaskToolsApi } from './taskTools';
import { createMockTaskToolsApi } from './taskToolsMock';
import { createQueuesApi, type QueuesApi } from './queues';
import { createMockQueuesApi } from './queuesMock';
import { createTeamsApi, type TeamsApi } from './teams';
import { createMockTeamsApi } from './teamsMock';
import { createMockTasksApi } from './tasksMock';
import { createWorkApi, type WorkApi } from './work';
import { createMockNotifyApi, createNotifyApi, type NotifyApi } from './notify';
import { createMockSoupApi, createSoupApi, type SoupApi } from './soup';
import { createMockWorkApi } from './workMock';
import { createDeskApi, type DeskApi } from './desk';
import { createMockDeskApi } from './deskMock';
import { createMoneyApi, type MoneyApi } from './money';
import { createMockMoneyApi } from './moneyMock';
import { createSalesApi, type SalesApi } from './sales';
import { createMockSalesApi } from './salesMock';
import { createDealApi, type DealApi } from './deal';
import { createMockDealApi } from './dealMock';
import { createSupplyApi, type SupplyApi } from './supply';
import { createMockSupplyApi } from './supplyMock';
import { createPeopleApi, type PeopleApi } from './people';
import { createMockPeopleApi } from './peopleMock';
import { createLearnApi, type LearnApi } from './learn';
import { createMockLearnApi } from './learnMock';
import { createMockToolsApi, createToolsApi, type ToolsApi } from './tools';
import { createSprocketApi, type SprocketApi } from './sprocket';
import { createMockSprocketApi } from './sprocketMock';
import { createMarketingApi, type MarketingApi } from './marketing';
import { createCustomerMessagesApi, createMockCustomerMessagesApi, type CustomerMessagesApi } from './customerMessages';
import { createMockMarketingApi, demoLeads } from './marketingMock';
import { createMockSiteOrdersApi, createSiteOrdersApi, type SiteOrdersApi } from './siteOrders';
import { createMockSiteLeadsApi, createSiteLeadsApi, type SiteLeadsApi } from './siteLeads';
import { createCatalogueApi, type CatalogueApi } from './catalogue';
import { createMockCatalogueApi, demoPosts } from './catalogueMock';
import { createAdminCompanyApi, createMockAdminCompanyApi, type AdminCompanyApi } from './adminCompany';
import { createAdminSiteApi, createMockAdminSiteApi, type AdminSiteApi } from './adminSite';
import { createAdminDeskApi, createMockAdminDeskApi, type AdminDeskApi } from './adminDesk';
import { createBlogMediaApi, createMockBlogMediaApi, type BlogMediaApi } from './blogMedia';
import { createPartnersApi, type PartnersApi } from './partners';
import { createMockPartnersApi } from './partnersMock';
import { createIncentivesApi, type IncentivesApi } from './incentives';
import { createMockIncentivesApi } from './incentivesMock';
import { downloadToCache } from '../files/download';
import { createPayDeskApi, type PayDeskApi } from './payDesk';
import { createBankTransfersApi, createMockBankTransfersApi, type BankTransfersApi } from './bankTransfers';
import { createDuesApi, type DuesApi } from './dues';
import { createMockDuesApi } from './duesMock';
import { createImportsApi, createMockImportsApi, type ImportsApi } from './imports';
import { createMockPayReportsApi, createPayReportsApi, type PayReportsApi } from './payReports';
import { createSupplierLedgerApi, type SupplierLedgerApi } from './supplierLedger';
import { createMockSupplierLedgerApi } from './supplierLedgerMock';
import { createSupplierFeedbackApi, type SupplierFeedbackApi } from './supplierFeedback';
import { createMockSupplierFeedbackApi } from './supplierFeedbackMock';
import { createSupplierBillsApi, type SupplierBillsApi } from './supplierBills';
import { createMockSupplierBillsApi } from './supplierBillsMock';
import { createGtmApi, type GtmApi } from './gtm';
import { createMockGtmApi } from './gtmMock';
import { createMockPayDeskApi } from './payDeskMock';
import { createOpsApi, type OpsApi } from './ops';
import { createMockOpsApi } from './opsMock';
import { createCalendarApi, type CalendarApi } from './calendar';
import { createMockOfficeHoursApi, createOfficeHoursApi, type OfficeHoursApi } from './officeHours';
import { createMockScorecardApi, createScorecardApi, type ScorecardApi } from './scorecard';
import { createMockCalendarApi } from './calendarMock';
import { createFilterChoices, createMockFilterChoices } from './filterChoices';
import { createCustomerMoneyApi, type CustomerMoneyApi } from './customerMoney';
import { createMockCustomerMoneyApi } from './customerMoneyMock';
import { createPromoApi, type PromoApi } from './promo';
import { createMockPromoApi } from './promoMock';

import { createOrderClaimsApi, type OrderClaimsApi } from './orderClaims';
import { createMockOrderClaimsApi } from './orderClaimsMock';
import { createOrderMoneyApi, type OrderMoneyApi } from './orderMoney';
import { createMockOrderMoneyApi } from './orderMoneyMock';

export const IS_MOCK = process.env.EXPO_PUBLIC_WS_MOCK === '1';

type Real = { http: import('./http').Http; API_URL: string };
/** Imported lazily so the demo build needs no API URL. */
// eslint-disable-next-line @typescript-eslint/no-require-imports
const real = (): Real => require('./client') as typeof import('./client');

export const staffApi: StaffApi = IS_MOCK ? createMockStaffApi() : createStaffApi(real().http);
export const ordersApi: OrdersApi = IS_MOCK ? createMockOrdersApi() : createOrdersApi(real().http);
export const leadsApi: LeadsApi = IS_MOCK ? createMockLeadsApi() : createLeadsApi(real().http);
/** Resolve / Open again on leads and customer chats. */
export const resolveApi: ResolveApi = IS_MOCK ? createMockResolveApi() : createResolveApi(real().http);
/** Home numbers, notifications, problems, quotations, approvals, parcel updates. */
export const workApi: WorkApi = IS_MOCK ? createMockWorkApi() : createWorkApi({ http: real().http, baseUrl: real().API_URL, downloadPdf: downloadToCache, isWeb: Platform.OS === 'web' });

/** The panel's own tasks and jobs (/staff/tasks), with the app's login. */
export const tasksApi: TasksApi = IS_MOCK
  ? createMockTasksApi()
  : createTasksApi({ http: real().http, isWeb: Platform.OS === 'web', downloadPdf: downloadToCache, baseUrl: real().API_URL });
/** Task links, time, month, many-at-once, team lists and projects (also /staff/tasks). */
export const taskToolsApi: TaskToolsApi = IS_MOCK ? createMockTaskToolsApi(tasksApi) : createTaskToolsApi(real().http);

/** Every team's own pages: delays, payments, Roav Points, Google reviews (+ the work queues). */
export const teamsApi: TeamsApi = IS_MOCK ? createMockTeamsApi() : createTeamsApi({ http: real().http, isWeb: Platform.OS === 'web' });

/** Website orders GTM claims, and the marketing head's decision. */
export const orderClaimsApi: OrderClaimsApi = IS_MOCK ? createMockOrderClaimsApi() : createOrderClaimsApi({ http: real().http });

/** One payment request opened: approve, decline, hold, record the payment (accounts and the admin). */
export const payDeskApi: PayDeskApi = IS_MOCK ? createMockPayDeskApi() : createPayDeskApi({ http: real().http, isWeb: Platform.OS === 'web' });

/** Many supplier payments in one transfer; the reimbursement report. */
export const payReportsApi: PayReportsApi = IS_MOCK ? createMockPayReportsApi() : createPayReportsApi({ http: real().http, isWeb: Platform.OS === 'web' });
/** Where an overseas purchase is. */
export const importsApi: ImportsApi = IS_MOCK ? createMockImportsApi() : createImportsApi({ http: real().http, isWeb: Platform.OS === 'web' });

/** Supplier credit, entry by entry. */
export const supplierLedgerApi: SupplierLedgerApi = IS_MOCK ? createMockSupplierLedgerApi() : createSupplierLedgerApi({ http: real().http, isWeb: Platform.OS === 'web' });

/** One customer bank transfer: details, edit, withdraw. */
export const bankTransfersApi: BankTransfersApi = IS_MOCK
  ? createMockBankTransfersApi(async (id) => (await workApi.bankTransfers(null, 'all')).transfers.find((t) => t.id === id)) : createBankTransfersApi(real().http);

/** How suppliers did on past orders. */
export const supplierFeedbackApi: SupplierFeedbackApi = IS_MOCK ? createMockSupplierFeedbackApi() : createSupplierFeedbackApi(real().http);
/** Subscriptions and dues, and the bills we owe suppliers. */
export const duesApi: DuesApi = IS_MOCK ? createMockDuesApi() : createDuesApi({ http: real().http, isWeb: Platform.OS === 'web' });
export const supplierBillsApi: SupplierBillsApi = IS_MOCK ? createMockSupplierBillsApi() : createSupplierBillsApi({ http: real().http, isWeb: Platform.OS === 'web' });

/** Notification centre, unread badge, mute settings and this phone's push token (/staff/workspace). */
export const notifyApi: NotifyApi = IS_MOCK ? createMockNotifyApi() : createNotifyApi(real().http);

/** My hot soup (staff only; the admin never holds soup). */
export const soupApi: SoupApi = IS_MOCK ? createMockSoupApi() : createSoupApi(real().http);

/** The team queues: work queues + line buttons, returns, extra charges, pay later, suppliers, enquiries, website errors. */
export const queuesApi: QueuesApi = IS_MOCK ? createMockQueuesApi() : createQueuesApi(real().http);

/** Packing & dispatch, GST invoices, handover, extra payments received, delivery fees. */
export const deskApi: DeskApi = IS_MOCK
  ? createMockDeskApi()
  : createDeskApi({ http: real().http, baseUrl: real().API_URL, downloadPdf: downloadToCache, isWeb: Platform.OS === 'web' });

/** Refunds, return refunds, supplier payments, supplier credit and supplier parts. */
export const moneyApi: MoneyApi = IS_MOCK ? createMockMoneyApi() : createMoneyApi({ http: real().http, isWeb: Platform.OS === 'web' });

/** Money actions on one order: customer bank details, refunds, price corrections, swaps, supplier deals. */
export const orderMoneyApi: OrderMoneyApi = IS_MOCK ? createMockOrderMoneyApi() : createOrderMoneyApi({ http: real().http, isWeb: Platform.OS === 'web' });

/** The quotation form, customers (B2B / B2C), past sales and sales ratings. */
export const salesApi: SalesApi = IS_MOCK ? createMockSalesApi(workApi) : createSalesApi(real().http);

/** An unpaid order's payment links, hold and cancel (the seller's side). */
export const dealApi: DealApi = IS_MOCK ? createMockDealApi() : createDealApi({ http: real().http, baseUrl: real().API_URL, downloadPdf: downloadToCache, isWeb: Platform.OS === 'web' });

/** The steps on a return, the supplier directory's add/edit, and one supplier enquiry. */
export const supplyApi: SupplyApi = IS_MOCK ? createMockSupplyApi() : createSupplyApi({ http: real().http, isWeb: Platform.OS === 'web' });

/** My profile, change password, my team, past members. */
export const peopleApi: PeopleApi = IS_MOCK ? createMockPeopleApi() : createPeopleApi({ http: real().http, isWeb: Platform.OS === 'web' });

/** Lessons and training. */
export const learnApi: LearnApi = IS_MOCK ? createMockLearnApi() : createLearnApi(real().http);

/** Procurement's shipping fee estimate. */
export const toolsApi: ToolsApi = IS_MOCK ? createMockToolsApi() : createToolsApi(real().http);

/** Sprocket, the read-only staff assistant. */
export const sprocketApi: SprocketApi = IS_MOCK ? createMockSprocketApi() : createSprocketApi(real().http);

/** The marketing panel's phone parts: coupons, promo banners, festival theme, consultations. */
export const marketingApi: MarketingApi = IS_MOCK ? createMockMarketingApi() : createMarketingApi(real().http);

/** Working the marketing Leads sheet: claim, owner, status, log a contact, many at once. */
export const siteLeadsApi: SiteLeadsApi = IS_MOCK ? createMockSiteLeadsApi(demoLeads) : createSiteLeadsApi(real().http);

/** The marketing Orders list's salesmen filter and its export. */
export const siteOrdersApi: SiteOrdersApi = IS_MOCK ? createMockSiteOrdersApi() : createSiteOrdersApi({ http: real().http, baseUrl: real().API_URL, download: downloadToCache });

/** Messages sent to customers (admin + marketing), read only. */
export const customerMessagesApi: CustomerMessagesApi = IS_MOCK ? createMockCustomerMessagesApi() : createCustomerMessagesApi(real().http);

/** Supplier partners (RV Partner review): accounts, listings, stock, price reviews, margin rules. */
export const partnersApi: PartnersApi = IS_MOCK ? createMockPartnersApi() : createPartnersApi(real().http, { baseUrl: real().API_URL, download: downloadToCache });

/** Products, brands, categories, vehicles, blog posts and page SEO (marketing + admin). */
export const catalogueApi: CatalogueApi = IS_MOCK ? createMockCatalogueApi() : createCatalogueApi({ http: real().http, isWeb: Platform.OS === 'web' });

/** Support tickets, product reviews, stock requests (admin only). */
export const adminDeskApi: AdminDeskApi = IS_MOCK ? createMockAdminDeskApi() : createAdminDeskApi(real().http);

/** Company overview, team activity, revenue, staff and teams (admin only). */
export const adminCompanyApi: AdminCompanyApi = IS_MOCK ? createMockAdminCompanyApi() : createAdminCompanyApi(real().http);
/** Customer reels, press coverage, Carkart trade prices (admin only). */
export const adminSiteApi: AdminSiteApi = IS_MOCK ? createMockAdminSiteApi() : createAdminSiteApi(real().http);

/** New blog posts, and the blog's photos, videos and counts (marketing + admin). */
export const blogMediaApi: BlogMediaApi = IS_MOCK
  ? createMockBlogMediaApi(({ seo, ...b }) => { demoPosts.unshift({ ...b, _id: `a${Date.now()}`, slug: `demo-${Date.now()}`, createdAt: new Date().toISOString(), seo: seo ?? null }); })
  : createBlogMediaApi(real().http);

/** Everyone's Roav Points, read only (accounts + admin). */
export const incentivesApi: IncentivesApi = IS_MOCK ? createMockIncentivesApi() : createIncentivesApi(real().http);

/** Courier partners, installers (the website's installer map) and the Approvals tab summary. */
export const opsApi: OpsApi = IS_MOCK ? createMockOpsApi() : createOpsApi({ http: real().http, isWeb: Platform.OS === 'web' });
/** GTM pages: daily target, team report, calls, checkout rescue, sales coupons. */
export const gtmApi: GtmApi = IS_MOCK ? createMockGtmApi() : createGtmApi(real().http, { baseUrl: real().API_URL, isWeb: Platform.OS === 'web' });

/** The weekly scorecard: own week, a head's team, the admin's every team. */
export const officeHoursApi: OfficeHoursApi = IS_MOCK ? createMockOfficeHoursApi() : createOfficeHoursApi(real().http);
export const scorecardApi: ScorecardApi = IS_MOCK ? createMockScorecardApi() : createScorecardApi(real().http);

/** The sales calendar: follow-ups, dues, meetings and tasks by date (the same one as RV web). */
export const calendarApi: CalendarApi = IS_MOCK ? createMockCalendarApi() : createCalendarApi(real().http);

/** QR coupons (GTM, marketing, admin) and customers' product questions (GTM, admin). */
export const promoApi: PromoApi = IS_MOCK ? createMockPromoApi() : createPromoApi(real().http);

/** The names a list can be filtered by. */
export const filterChoices = IS_MOCK ? createMockFilterChoices() : createFilterChoices(real().http);

/** Every payment, to look at only (the Procurement head). */
export const customerMoneyApi: CustomerMoneyApi = IS_MOCK ? createMockCustomerMoneyApi() : createCustomerMoneyApi(real().http);

export { ApiError, errorMessage } from './http';
export type * from './types';
export type * from './tasks';
export type * from './taskTools';
export type * from './teams';
export type * from './payDesk';
export type { TransferDetails, TransferFull } from './bankTransfers';
export type { Due, DueOptions, DuesApi } from './dues';
export type { LedgerBalance, LedgerEntry, SupplierLedgerApi } from './supplierLedger';
export type { SupplierBill, SupplierBillsApi } from './supplierBills';
export type * from './customerMessages';
export type * from './queues';
export type * from './notify';
export type * from './soup';
export type * from './desk';
export type * from './money';
export type * from './orderMoney';
export type * from './sales';
export type * from './supply';
export type * from './people';
export type * from './learn';
export type * from './tools';
export type * from './sprocket';
export type * from './marketing';
export type * from './marketingOffers';
export type * from './catalogue';
export type * from './partners';
export type * from './incentives';
export type * from './ops';
export type * from './gtm';
export type * from './scorecard';
export type * from './promo';
export type * from './customerMoney';
export type { ResolutionEntry, Resolved, ResolveInfo, ResolveKind } from './resolve';
export type { OrderList } from './orders';
export type { LeadSort, LeadView, FollowUpInput } from './leads';
export type {
  BankTransfer, BankTransferPage, InboxItem, InboxPage, ParcelStepStatus, PaymentPage, PaymentRequest, Problem, ProblemOutcome,
  ProblemPage, ProblemRow, ProblemStatus, ProblemTab, Quotation, QuotationPage, QuotationStatus, QuotationTab, TaskSummary,
  TeamOverview, WorkApi,
} from './work';
export { PARCEL_STEPS, PROBLEM_OUTCOMES, clientId, reasonProblem } from './work';

/** Can the server be reached right now? (The offline banner's re-check.) */
export function pingApi(): Promise<boolean> {
  if (IS_MOCK) return Promise.resolve(true);
  return real().http.ping();
}
