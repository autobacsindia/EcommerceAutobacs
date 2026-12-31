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
