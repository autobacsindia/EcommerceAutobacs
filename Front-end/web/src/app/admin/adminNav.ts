/**
 * The admin sidebar, grouped by what the admin is trying to do.
 *
 * Navigation only: every href is an existing page and none moved. The first
 * group has no title and is always open — the few pages used every day. Each
 * other group has an icon and a one-line hint so its contents are clear while
 * it is folded. `keywords` let the menu's "Find a page" box match words the
 * label does not use ("money" finds Payments).
 *
 * The whole admin panel is admin-only (app/admin/layout.tsx checks the role on
 * the server), so no item here carries its own role rule.
 */
import {
  AlarmClock, BellRing, BookOpenCheck, Briefcase, Bug, Building2, Calculator, CalendarDays, Car, ChartLine, Clapperboard,
  ClipboardCheck, Coins, CreditCard, Factory, FerrisWheel, Flame, FolderTree, Gift, Globe, GraduationCap, HandCoins,
  Handshake, History, Home, MapPin, Hourglass, IdCard, Images, Inbox, KeyRound, Landmark, LayoutDashboard, Lightbulb, ListTodo,
  MailCheck, Megaphone, MessageCircleQuestion, MessageSquareQuote, MessagesSquare, Package, PackageCheck, Percent, PhoneIncoming, Printer, ReceiptText, ScanSearch, Settings, ShieldCheck,
  ShoppingBag, Sparkles, SquarePen, Star, Tag, Target, ThumbsUp, TicketPercent, Timer, Trophy, Truck, Undo2,
  UserCheck, UserMinus, UserRoundCog, Users, Wallet, Zap,
  BarChart3,
  QrCode,
  Wrench,
} from 'lucide-react';
import SprocketIcon from '@/components/sprocket/SprocketIcon';
import type { LucideIcon } from 'lucide-react';
import { HR_NAV, isHrPageActive } from '@/components/hr/hrNav';

export interface AdminNavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Extra words the "Find a page" box matches (old names, plain synonyms). */
  keywords?: string;
}

export interface AdminNavGroup {
  /** Stable id, used to remember open / closed groups. */
  id: string;
  /** No title = the always-open group at the top. */
  title?: string;
  icon?: LucideIcon;
  /** One line under a folded group's name: what is inside. */
  hint?: string;
  items: AdminNavItem[];
}

const CAREERS: AdminNavItem = { href: '/admin/careers', label: 'Careers', icon: GraduationCap, keywords: 'jobs hiring' };

/**
 * Everything in the HR panel, for when HR is away: the same screens at the same
 * addresses (app/hr/layout.tsx keeps an admin inside this panel). Built from HR's
 * own menu, so a new HR screen appears here by itself. Two differences: Careers is
 * the admin page that was always here, and "Workflows" is already the admin's own.
 */
const HR_ITEMS: AdminNavItem[] = HR_NAV.map((item) => {
  if (item.href === '/hr/careers') return CAREERS;
  return item.href === '/hr/workflows' ? { ...item, label: 'HR guides', keywords: 'workflows how to steps' } : item;
});

export const ADMIN_NAV: AdminNavGroup[] = [
  {
    id: 'home',
    items: [
      { href: '/admin', label: 'Dashboard', icon: LayoutDashboard, keywords: 'home start' },
      { href: '/admin/overview', label: 'Company overview', icon: Building2, keywords: 'summary today' },
      // Every approval in one place (owner, 2026-12-12): orders waiting for approval, payments,
      // discounts, refunds, supplier changes, leave, reviews… each with a count.
      { href: '/admin/approvals', label: 'Approvals', icon: ClipboardCheck, keywords: 'approve waiting for approval accounts discounts bank transfers pending decide' },
      { href: '/admin/lookup', label: 'Find by ID', icon: ScanSearch, keywords: 'search lookup order id' },
      { href: '/admin/chat', label: 'Team Chat', icon: MessagesSquare, keywords: 'messages' },
      { href: '/admin/sprocket', label: 'Sprocket', icon: SprocketIcon, keywords: 'ai assistant briefing ask help' },
      { href: '/admin/tasks', label: 'Tasks', icon: ListTodo, keywords: 'projects to do' },
    ],
  },
  {
    id: 'orders',
    title: 'Orders & customers',
    icon: Package,
    hint: 'Orders, returns, refunds',
    items: [
      { href: '/admin/orders', label: 'Orders', icon: Package },
      { href: '/admin/returns', label: 'Returns', icon: Undo2 },
      { href: '/admin/returns-workflow', label: 'Return steps by team', icon: Undo2, keywords: 'returns workflow' },
      // Orders whose customer needs someone to fit the parts (Operations finds them; the admin oversees).
      { href: '/admin/installer-requests', label: 'Installer needed', icon: Wrench, keywords: 'fitting installer find order' },
      { href: '/admin/refunds', label: 'Refunds', icon: HandCoins, keywords: 'money back' },
      { href: '/admin/support', label: 'Customer messages', icon: Inbox, keywords: 'inbox support tickets' },
      // Every email / WhatsApp message to a customer, and whether it went.
      { href: '/admin/customer-messages', label: 'Messages sent (email & WhatsApp)', icon: MailCheck, keywords: 'history log order updates failed notifications waplify zeptomail' },
      { href: '/admin/users', label: 'Customer accounts', icon: Users, keywords: 'users people' },
      { href: '/admin/customer-types', label: 'Customer types · B2B / B2C', icon: Building2, keywords: 'business' },
      { href: '/admin/reviews', label: 'Product reviews', icon: Star, keywords: 'ratings' },
      // Customer questions on product pages: held until staff publish an answer.
      { href: '/admin/questions', label: 'Product questions', icon: MessageCircleQuestion, keywords: 'ask answer q&a' },
      { href: '/admin/consultation', label: 'Consultation requests', icon: Target, keywords: 'consultancy' },
    ],
  },
  {
    id: 'catalog',
    title: 'Products & catalog',
    icon: ShoppingBag,
    hint: 'Products, brands, vehicles',
    items: [
      { href: '/admin/products', label: 'Products', icon: ShoppingBag, keywords: 'items catalogue' },
      { href: '/admin/brands', label: 'Brands', icon: Tag },
      { href: '/admin/categories', label: 'Categories', icon: FolderTree },
      { href: '/admin/vehicles', label: 'Vehicles', icon: Car, keywords: 'cars fitment' },
      { href: '/admin/stock-requests', label: 'Stock requests', icon: BellRing, keywords: 'out of stock notify back in stock' },
    ],
  },
  {
    id: 'offers',
    title: 'Offers & rewards',
    icon: TicketPercent,
    hint: 'Coupons, points, affiliates',
    items: [
      { href: '/admin/coupons', label: 'Coupons', icon: TicketPercent, keywords: 'discount code' },
      { href: '/admin/qr-campaigns', label: 'QR coupons', icon: QrCode, keywords: 'scan gift card leads social media' },
      { href: '/admin/campaigns', label: 'Campaigns', icon: Gift, keywords: 'sale offer' },
      { href: '/admin/loyalty', label: 'Karma Points (customers)', icon: Sparkles, keywords: 'loyalty' },
      { href: '/admin/spin', label: 'Spin to Win', icon: FerrisWheel, keywords: 'goodies game' },
      { href: '/admin/affiliates', label: 'Affiliates', icon: Handshake, keywords: 'partners referral' },
      // "Who is due" is the question you start from; "what have we already paid" is the follow-up.
      { href: '/admin/affiliates/payout-queue', label: 'Affiliates · due to pay', icon: Hourglass, keywords: 'payout queue' },
      { href: '/admin/affiliates/payouts', label: 'Affiliates · paid', icon: Wallet, keywords: 'affiliate payouts batches' },
    ],
  },
  {
    id: 'money',
    title: 'Money',
    icon: Wallet,
    hint: 'Revenue, margins, payments',
    items: [
      { href: '/admin/revenue', label: 'Company revenue', icon: Landmark, keywords: 'sales income zoho' },
      { href: '/admin/margins', label: 'Margins', icon: Percent, keywords: 'profit' },
      { href: '/admin/analytics', label: 'Analytics', icon: ChartLine, keywords: 'reports charts' },
      // GTM discounts above 10% waiting for approval (the GTM head approves them too). Also a section of Approvals.
      { href: '/admin/discount-approvals', label: 'Discount approvals', icon: ShieldCheck },
      { href: '/admin/payments', label: 'Payments', icon: CreditCard, keywords: 'razorpay' },
      { href: '/admin/bank-transfers', label: 'Bank transfers', icon: Landmark, keywords: 'neft upi' },
      { href: '/admin/extra-charges', label: 'Extra charges', icon: Coins },
      { href: '/admin/extra-received', label: 'Extra payments received', icon: Wallet, keywords: 'upi paid outside extra money' },
      { href: '/admin/gst-invoices', label: 'GST invoices', icon: ReceiptText, keywords: 'zoho tax invoice' },
      { href: '/admin/pre-orders', label: 'Pre-orders', icon: PackageCheck, keywords: 'booking token balance advance' },
      { href: '/admin/pay-later', label: 'Pay later · B2B / B2C', icon: Hourglass, keywords: 'credit dues' },
    ],
  },
  {
    id: 'suppliers',
    title: 'Suppliers',
    icon: Factory,
    hint: 'Suppliers, partners, enquiries',
    items: [
      { href: '/admin/suppliers', label: 'Suppliers', icon: Factory, keywords: 'vendors credit' },
      { href: '/admin/supplier-ratings', label: 'Supplier ratings', icon: Star, keywords: 'supplier feedback quality performance' },
      { href: '/admin/couriers', label: 'Courier partners', icon: Truck, keywords: 'courier delhivery dtdc shipping pay' },
      { href: '/admin/supplier-partners', label: 'Supplier partners', icon: Handshake, keywords: 'partner app' },
      { href: '/admin/supplier-enquiries', label: 'Supplier enquiries', icon: MessageSquareQuote, keywords: 'procurement quotes' },
    ],
  },
  {
    id: 'sales',
    title: 'Sales & leads',
    icon: Briefcase,
    hint: 'Leads, reps, ratings',
    items: [
      { href: '/admin/calendar', label: 'Sales calendar', icon: CalendarDays, keywords: 'schedule follow-ups meetings dues month' },
      { href: '/admin/leads', label: 'Leads', icon: Briefcase, keywords: 'crm enquiries' },
      { href: '/admin/meta-leads', label: 'Leads from Meta ads', icon: Briefcase, keywords: 'meta leads facebook instagram' },
      // Comment a keyword on our reel → automatic DM + GTM lead (Dec 2026).
      { href: '/admin/instagram-autodm', label: 'Instagram auto-DM', icon: MessageSquareQuote, keywords: 'instagram comment keyword reel dm direct message manychat' },
      { href: '/admin/whatsapp-chats', label: 'WhatsApp chats', icon: MessagesSquare, keywords: 'rexa assistant bot customer chat waplify' },
      { href: '/admin/calls', label: 'Calls', icon: PhoneIncoming, keywords: 'phone exotel missed call back recording' },
      { href: '/admin/sales-reps', label: 'Sales reps', icon: UserRoundCog },
      { href: '/admin/incentives', label: 'Roav Points (staff rewards)', icon: Trophy, keywords: 'incentives' },
      { href: '/admin/google-reviews', label: 'Google reviews', icon: ThumbsUp },
      { href: '/admin/order-claims', label: 'Claimed website orders', icon: HandCoins, keywords: 'gtm claim sold by salesman points' },
      { href: '/admin/sales-report', label: 'Sales team report', icon: BarChart3 },
      { href: '/admin/sales-ratings', label: 'Service ratings', icon: Star },
      { href: '/admin/past-sales', label: 'Past sales', icon: History, keywords: 'offline import' },
      { href: '/admin/sprocket/facts', label: 'Sprocket facts', icon: SprocketIcon, keywords: 'ai call answers delivery cod returns warranty fitting store policy' },
    ],
  },
  {
    id: 'hr',
    title: 'HR',
    icon: UserCheck,
    hint: 'Attendance, leave, salary, people',
    items: HR_ITEMS,
  },
  {
    id: 'team',
    title: 'Team',
    icon: Users,
    hint: 'Staff, training, handover',
    items: [
      { href: '/admin/staff', label: 'Staff & teams', icon: IdCard, keywords: 'employees people hr' },
      { href: '/admin/team-activity', label: 'Team activity', icon: Timer },
      // The anonymous year-end staff survey's results (the survey itself is /thank-you-2026).
      { href: '/admin/staff-survey', label: 'Staff survey', icon: MessageSquareQuote, keywords: 'year end feedback anonymous enps' },
      { href: '/admin/delays', label: 'Delays by person', icon: AlarmClock, keywords: 'late' },
      // Every department's waiting work, coloured by how long it has been held.
      { href: '/admin/hot-soup', label: 'Hot soup', icon: Flame, keywords: 'late waiting heat board summary' },
      // One card per person per week, every team: leads, quotes, orders, hot soup, tasks.
      { href: '/admin/scorecard', label: 'Weekly scorecard', icon: ClipboardCheck, keywords: 'score performance week kpi report card' },
      { href: '/admin/problems', label: 'Problems', icon: Lightbulb, keywords: 'issues' },
      { href: '/admin/lessons', label: 'Lessons', icon: GraduationCap },
      { href: '/admin/training', label: 'Training', icon: BookOpenCheck },
      { href: '/admin/handover', label: 'Handover', icon: Handshake },
      { href: '/admin/past-members', label: 'Past members', icon: UserMinus, keywords: 'left former' },
    ],
  },
  {
    id: 'website',
    title: 'Website & content',
    icon: Globe,
    hint: 'Blog, reels, SEO, errors',
    items: [
      // Shoppable product videos for the mobile app — review queue + team upload.
      { href: '/admin/reels', label: 'Reels', icon: Clapperboard, keywords: 'videos app' },
      { href: '/admin/blog', label: 'Blog', icon: SquarePen, keywords: 'articles' },
      { href: '/admin/promo-banners', label: 'Promo banner', icon: Megaphone },
      { href: '/admin/festival-theme', label: 'Festival theme', icon: Sparkles, keywords: 'christmas diwali' },
      { href: '/admin/media', label: 'Media library', icon: Images, keywords: 'images photos' },
      { href: '/admin/installers', label: 'Installers', icon: MapPin, keywords: 'fitting partners dealers map installer finder' },
      { href: '/admin/seo', label: 'Page SEO (Google)', icon: Globe, keywords: 'pages seo' },
      // Problems customers hit on the website (crashes, failed payments, careers uploads).
      { href: '/admin/customer-behaviour', label: 'Customer behaviour', icon: ChartLine, keywords: 'funnel visitors drop off abandoned cart searches website traffic conversion' },
      { href: '/admin/site-errors', label: 'Website errors', icon: Bug, keywords: 'crashes' },
      { href: '/admin/pop-ups', label: 'Pop-up check', icon: BellRing, keywords: 'popups' },
    ],
  },
  {
    id: 'settings',
    title: 'Settings & tools',
    icon: Settings,
    hint: 'Delivery fees, calculators',
    items: [
      // Rates for the itemised delivery fees charged at checkout + remote (ODA) PINs.
      { href: '/admin/delivery-fees', label: 'Delivery fees', icon: Truck, keywords: 'shipping oda pin' },
      { href: '/admin/price-calculator', label: 'Price calculator', icon: Calculator },
      { href: '/admin/shipping-calculator', label: 'Shipping calculator', icon: Truck },
      // Department Google accounts (sales@ → Google Calendar) and which staff may use each.
      { href: '/admin/google-accounts', label: 'Google accounts', icon: KeyRound, keywords: 'calendar meet drive gmail email connect workspace' },
      // The printable slips a project offers in "Create slip" (delivery slip, driver authorisation…).
      { href: '/admin/slip-templates', label: 'Slip templates', icon: Printer, keywords: 'print' },
      { href: '/admin/workflows', label: 'Workflows (how to do each job)', icon: Zap, keywords: 'process guide steps help how things work' },
    ],
  },
  /*
    Deliberately NOT in the menu:
    - "Goodies to pack": a won goodie is a fulfilment unit, so an order that owes one stays
      open in Orders (🎁 filter + row chip). A second list would be a second place to forget.
    - /admin/warehouses: built and working, but hidden until inventory goes live.
    - /admin/dashboard: what /admin redirects to; "Dashboard" lights on it.
    - /admin/profile: the name card at the bottom of the menu.
  */
];

/** Every item, in menu order. */
export const allAdminNavItems = (): AdminNavItem[] => ADMIN_NAV.flatMap((g) => g.items);

/**
 * The ONE nav item for the current page: the longest href that equals the path or is a
 * parent of it, so `/admin/orders/123` lights "Orders" and `/admin/affiliates/payouts`
 * does not also light "Affiliates". `/admin/dashboard` is where `/admin` redirects.
 */
export function activeAdminHref(pathname: string): string | null {
  const path = pathname === '/admin/dashboard' || pathname.startsWith('/admin/dashboard/') ? '/admin' : pathname;
  let best: string | null = null;
  for (const { href } of allAdminNavItems()) {
    const hit = href === '/admin' ? path === '/admin' : isHrPageActive(path, href);
    if (hit && (!best || href.length > best.length)) best = href;
  }
  return best;
}

/** Remembers which groups this viewer left open, per browser. */
export const navOpenKey = (viewer: string | undefined) => `admin-nav-open:${viewer || 'me'}`;

export function readOpenGroups(key: string): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).filter(([, v]) => typeof v === 'boolean')) as Record<string, boolean>;
  } catch {
    return {};
  }
}

export function writeOpenGroups(key: string, open: Record<string, boolean>): void {
  try {
    localStorage.setItem(key, JSON.stringify(open));
  } catch {
    /* storage blocked or full: remembered for this visit only */
  }
}
