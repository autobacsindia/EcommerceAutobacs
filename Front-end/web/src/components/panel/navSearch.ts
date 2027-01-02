/**
 * The staff panels' "Find a page" search, like the search in a phone's
 * Settings app: type "refund" or "salary" and every matching menu link shows,
 * including links folded inside a group or under "More".
 *
 * It only ever searches the links the layout already gave the menu. Who may
 * see what is decided before this runs (adminNav, TeamLayoutClient `navFor`,
 * HR_NAV_GROUPS), so a search can never surface a page the person's role
 * cannot open — it has nothing else to look in.
 */

/** What a search looks at for one link. */
export type SearchableNavItem = { href: string; label: string; keywords?: string };
export type SearchableNavSection<T extends SearchableNavItem> = { title?: string; items: T[]; more?: T[] };
export type NavHit<T> = { item: T; group?: string };

/**
 * Plain words staff use for a page that its menu name does not say. Keyed by
 * the page's path inside its panel, so `/admin/refunds` and `/team/refunds`
 * share one entry and the marketing copies (`/team/marketing/coupons`) share
 * the admin's. A page missing here is still found by its name.
 */
const PAGE_KEYWORDS: Record<string, string> = {
  '': 'home dashboard start',
  chat: 'messages talk team chat',
  sprocket: 'ai assistant ask help briefing',
  tasks: 'to do todo projects jobs work',
  delays: 'late overdue pending',
  'hot-soup': 'late waiting urgent holding',
  problems: 'issues solutions fixes',
  lessons: 'learning course',
  training: 'learning course',
  handover: 'hand over leave cover',
  'past-members': 'left former resigned ex staff',
  members: 'my team people colleagues staff',
  help: 'faq how to guide',
  workflows: 'how to guide steps process my job responsibilities learn new joiner',
  profile: 'my account photo name',
  orders: 'paid processing in progress',
  'orders/delivered': 'completed finished done',
  leads: 'enquiries crm prospects',
  'meta-leads': 'facebook instagram ads sheet',
  'whatsapp-chats': 'customer chat waplify bot rexa',
  calls: 'phone exotel missed call back recording',
  'sales-playbook': 'script how to sell guide',
  'sales/new': 'create quote estimate new order',
  'sales/pay-first': 'advance payment link prepaid',
  'sales/quotations': 'quotes estimates',
  'sales/coupons': 'coupon code discount offer one time customer',
  sales: 'my orders team orders sold',
  decisions: 'out of stock call customer choice',
  procurement: 'buy purchase order to do',
  deliveries: 'shipping courier dispatch parcels tracking',
  approvals: 'approve pending accounts waiting',
  refunds: 'money back refund return cancel',
  'gst-invoices': 'tax invoice zoho bill',
  returns: 'return refund exchange pick up',
  'bank-transfers': 'neft upi rtgs payment',
  'extra-charges': 'additional amount extra money',
  'extra-received': 'extra payment upi paid outside',
  'pay-later': 'credit dues b2b outstanding',
  customers: 'b2b b2c business accounts',
  'customer-types': 'b2b b2c business',
  'past-sales': 'offline old import history',
  payments: 'expenses claims pay supplier fuel reimbursement bill money',
  suppliers: 'vendors credit dues',
  'supplier-ratings': 'supplier feedback quality performance stars review past orders',
  partners: 'supplier partner app sign ups',
  'supplier-partners': 'partner app sign ups',
  'supplier-enquiries': 'quotes prices procurement whatsapp',
  'price-calculator': 'margin pricing cost',
  'shipping-calculator': 'courier cost freight',
  'delivery-fees': 'shipping rates courier oda pin',
  'roav-points': 'incentives rewards points score',
  'roav-points/calculator': 'incentives rewards estimate level sales needed next slab',
  'roav-points/all': 'incentives rewards points score',
  incentives: 'rewards points score',
  'google-reviews': 'ratings screenshots stars',
  'order-claims': 'claim website order points sold by phone customer called',
  questions: 'product questions ask answer q&a',
  'sales-ratings': 'service ratings feedback stars',
  'customer-behaviour': 'product visits views popular products funnel visitors drop off abandoned cart searches traffic conversion',
  'site-errors': 'bugs crashes website problems failed',
  products: 'items catalogue catalog stock price',
  brands: 'makers logos',
  categories: 'catalogue groups',
  vehicles: 'cars models fitment',
  coupons: 'discount code offer promo',
  'qr-campaigns': 'qr code scan gift card coupon leads social media poster',
  'sales/qr-coupons': 'qr code scan gift card leads social media',
  campaigns: 'sale offer festive',
  spin: 'wheel game prizes goodies',
  'promo-banners': 'offer strip banner announcement',
  'festival-theme': 'christmas diwali black friday look',
  blog: 'articles posts news media',
  seo: 'google titles meta descriptions',
  installers: 'fitting partners dealers map installer finder',
  consultation: 'consultancy specialist requests',
  'customer-messages': 'email whatsapp sent failed notifications log',
  'instagram-autodm': 'instagram comment keyword reel dm direct message manychat auto reply',
  // HR panel (its own paths).
  // Both the HR team's "HR panel" link and the HR panel's own "Today's attendance".
  '/hr': 'hr attendance today present absent punch',
  '/hr/leave': 'holiday time off absence vacation',
  '/hr/reasons': 'alarm late reasons',
  '/hr/late-early': 'attendance late early report punctuality',
  '/hr/employees': 'staff people team members',
  '/hr/logins': 'password username access admin pause block sign out staff account',
  '/hr/payroll': 'salary salaries pay slip wages payslip',
  '/hr/careers': 'jobs hiring applications vacancies',
  '/hr/announcements': 'notice notices circular news broadcast message all staff',
  '/hr/leave-types': 'holiday time off',
  '/hr/rules': 'attendance policy timings office hours',
  '/hr/settings': 'office locations geofence sites',
};

/** `/team/marketing/coupons` → `coupons`, `/admin` → ``, `/hr/payroll` stays whole. */
export function pageKey(href: string): string {
  const path = href.split(/[?#]/)[0].replace(/\/+$/, '');
  const m = /^\/(?:team\/marketing|admin|team)(?:\/(.*))?$/.exec(path);
  return m ? (m[1] ?? '') : path;
}

/** The extra words for a link: its own, plus the shared ones for its page. */
export const keywordsFor = (item: SearchableNavItem): string =>
  [item.keywords, PAGE_KEYWORDS[pageKey(item.href)]].filter(Boolean).join(' ');

const words = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/** Edit distance with swapped neighbours counting as one typo ("attnedance"). */
export function typoDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** Short words must be typed right (a typo in "gst" is a different word); longer ones may slip. */
const allowedTypos = (len: number) => (len >= 7 ? 2 : len >= 4 ? 1 : 0);

/**
 * How well one typed word fits one field: 3 = a word starts with it,
 * 2 = it appears inside, 1 = it is a near-miss (typo), 0 = no.
 */
function fit(term: string, text: string, tokens: string[]): number {
  if (tokens.some((t) => t.startsWith(term))) return 3;
  if (text.includes(term)) return 2;
  const typos = allowedTypos(term.length);
  if (!typos) return 0;
  // Compare with the whole word and with its start, so "refnd" fits "refunds"
  // and "payrol" fits "payroll" while the person is still typing.
  const near = tokens.some((t) => [t, t.slice(0, term.length - 1), t.slice(0, term.length), t.slice(0, term.length + 1)]
    .some((piece) => piece.length >= term.length - typos && typoDistance(term, piece) <= typos));
  return near ? 1 : 0;
}

/** The label counts most, then the extra words, then the group name. */
const FIELD_WEIGHT = { label: 4, keywords: 2, group: 1 } as const;

/**
 * Every typed word must fit the link's label, extra words or group name. Case
 * is ignored and small typos are forgiven. Best matches first (a label that
 * starts with the word beats a synonym); ties keep menu order. A page listed
 * twice is shown once.
 */
export function searchNav<T extends SearchableNavItem>(sections: SearchableNavSection<T>[], query: string): NavHit<T>[] {
  const terms = words(query);
  if (!terms.length) return [];
  const seen = new Set<string>();
  const scored: { hit: NavHit<T>; score: number; order: number }[] = [];
  let order = 0;
  for (const section of sections) {
    for (const item of [...section.items, ...(section.more ?? [])]) {
      order += 1;
      if (seen.has(item.href)) continue;
      seen.add(item.href);
      const fields = [
        { text: item.label.toLowerCase(), weight: FIELD_WEIGHT.label },
        { text: keywordsFor(item).toLowerCase(), weight: FIELD_WEIGHT.keywords },
        { text: (section.title ?? '').toLowerCase(), weight: FIELD_WEIGHT.group },
      ].map((f) => ({ ...f, tokens: words(f.text) }));
      let score = 0;
      let all = true;
      for (const term of terms) {
        const best = Math.max(...fields.map((f) => fit(term, f.text, f.tokens) * f.weight));
        if (!best) { all = false; break; }
        score += best;
      }
      if (all) scored.push({ hit: { item, group: section.title }, score, order });
    }
  }
  return scored.sort((a, b) => b.score - a.score || a.order - b.order).map((s) => s.hit);
}
