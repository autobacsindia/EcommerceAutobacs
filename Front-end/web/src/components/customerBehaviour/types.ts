/** What GET /journey/report answers (Back-end/server/services/journey/report.js). */
export type StageKey = 'visit' | 'product' | 'cart' | 'login' | 'checkout' | 'payment' | 'order';
export type VisitType = 'browsing' | 'high_interest' | 'repeated_search' | 'cart_left' | 'login_left' | 'checkout_left' | 'payment_left' | 'converted';

export interface FunnelStage {
  key: StageKey;
  people: number;
  continued: number | null;
  left: number | null;
  continuedPct: number | null;
  leftPct: number | null;
  ofAllPct: number | null;
  known: { fault: number; refused: number; closed?: number } | null;
}
export interface DayRow { day: string; visits: number; people: number; carts: number; checkouts: number; paid: number }
export interface ProductRow { id: string; name: string; slug: string | null; viewed: number; carted: number; notBought: number }
export interface TermRow { term: string; visits: number; empty: number; noProduct: number }
export interface PageRow { page: string; visits: number; exits: number; landings: number; exitPct: number | null }
export interface GroupRow { key: string; visits: number; people: number; carts: number; paid: number }
export interface ProblemRow { kind: string; code: string; technical: boolean; visits: number; people: number; last: string }
export type Area = 'home' | 'products' | 'search' | 'category' | 'product' | 'offers' | 'wishlist' | 'cart' | 'login' | 'checkout' | 'payment'
  | 'orders' | 'account' | 'help' | 'installers' | 'articles' | 'other';
export type Reason = 'payment_declined' | 'payment_closed' | 'site_error' | 'checkout_refused' | 'login_refused' | 'search_empty' | 'contacted'
  | 'social_login' | 'login_not_tried' | 'checkout_unfinished' | 'cart_seen' | 'quick_exit' | 'one_page' | 'unknown';
export type Action = 'product' | 'search' | 'search_empty' | 'filter' | 'wish_add' | 'cart_add' | 'cart_remove' | 'login_open' | 'login_fail' | 'login_ok'
  | 'login_away' | 'signup_ok' | 'signup_fail' | 'checkout' | 'pay_method' | 'pay_open' | 'pay_fail' | 'pay_close' | 'contact' | 'error';
export interface LeavingRow { area: Area; visits: number; reasons: { reason: Reason; visits: number }[] }
/** `…` stands for the middle of a long route. */
export interface RouteRow { route: (Area | '…')[]; visits: number; bought: number }
export interface ActionRow { key: Action; visits: number; bought: number }
/** One page or action of a visit, in order. */
export interface Step { k: string; p?: string; sec?: number; r?: string; q?: string; n?: number; product?: string | null }
export interface Visit {
  id: string; hour: string; seconds: number; device: string; source: string; type: VisitType;
  exitArea: Area; reason: Reason | null; steps: Step[];
}
export interface Insight { key: string; kind: 'fault' | 'pattern'; title: string; detail: string; advice: string }

export interface Report {
  asOf: string;
  /** Whether this person may see named customers (the API decides). */
  seesCustomers: boolean;
  filter: { from: string; to: string };
  totals: {
    visits: number; visitors: number; remembered: number; returning: number; productViews: number; withCart: number;
    checkouts: number; payments: number; paid: number; searches: number; abandonedCarts: number; converted: number;
    conversionPct: number | null; leftForSocialLogin: number;
  };
  orders: { placed: number; paid: number };
  funnel: FunnelStage[];
  worst: StageKey | null;
  types: { key: VisitType; people: number }[];
  /** Missing for a few minutes around a release: the page and the server go live separately. */
  leaving?: LeavingRow[];
  routes?: RouteRow[];
  actions?: ActionRow[];
  days: DayRow[];
  topPages: PageRow[];
  exitPages: PageRow[];
  products: ProductRow[];
  unbought: ProductRow[];
  searches: TermRow[];
  emptySearches: TermRow[];
  devices: GroupRow[];
  sources: GroupRow[];
  problems: ProblemRow[];
  insights: { enough: boolean; needed: number; items: Insight[] } | null;
}
export interface HistoryDay { day: string; visits: number; people: number; carts: number; checkouts: number; paid: number; orders: number; conversionPct: number | null }
export interface Customer {
  id: string; name: string; type: VisitType; visits: number; last: string; products: string[];
  problems: { kind: string; code: string; technical: boolean }[]; contacted: string | null;
  lead: { status: string; taken: boolean } | null;
}
