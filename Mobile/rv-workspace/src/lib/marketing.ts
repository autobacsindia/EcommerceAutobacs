/**
 * Marketing panel on the phone — the list of RV web's marketing areas
 * (Front-end/web/src/app/team/marketingAreas.ts, same order and words) and
 * where each one lives, plus the words the web pages print. Pure, tested.
 */
import type { BannerState, Coupon, FestivalTheme, FestivalThemeBody } from '../api/marketing';

export type MarketingAreaKey =
  | 'products' | 'brands' | 'categories' | 'vehicles' | 'orders' | 'extra-received' | 'blog' | 'seo' | 'coupons'
  | 'qr-campaigns' | 'campaigns' | 'spin' | 'promo-banners' | 'festival-theme' | 'leads' | 'instagram-autodm' | 'consultation' | 'customer-messages' | 'site-errors';

export type MarketingArea = {
  key: MarketingAreaKey;
  label: string;
  text: string;
  /** The app screen, or null when the area stays on RV web. */
  href: '/marketing/leads' | '/marketing/orders' | '/marketing/coupons' | '/marketing/banners' | '/marketing/festival' | '/marketing/consultations' | '/marketing/campaigns' | '/marketing/spin' | '/marketing/instagram' | '/extra-received' | '/site-errors' | '/customer-messages' | '/qr-coupons'
    | '/marketing/products' | '/marketing/brands' | '/marketing/categories' | '/marketing/vehicles' | '/marketing/blog' | '/marketing/seo' | null;
  /** Why it stays on RV web (shown under the row). */
  webOnly?: string;
};

export const MARKETING_AREAS: MarketingArea[] = [
  { key: 'products', label: 'Products', text: 'Edit products — names, prices, images, stock and SEO. New products and models are added on RV web.', href: '/marketing/products' },
  { key: 'brands', label: 'Brands', text: 'Brand pages, logos and which products belong to each brand.', href: '/marketing/brands' },
  { key: 'categories', label: 'Categories', text: 'The category tree, featured categories and their pages.', href: '/marketing/categories' },
  { key: 'vehicles', label: 'Vehicles', text: 'Car makes and models, and which products fit each one.', href: '/marketing/vehicles' },
  { key: 'orders', label: 'Orders', text: 'Every order with its status, payment, refund and source, and export to Excel. To look at: the order page is on RV web.', href: '/marketing/orders' },
  { key: 'extra-received', label: 'Extra payments received', text: 'Extra money customers paid outside the website, with screenshot and reason.', href: '/extra-received' },
  { key: 'blog', label: 'Blog & media', text: 'Edit and publish blog posts, approve comments. New posts, the gallery and videos are on RV web.', href: '/marketing/blog' },
  { key: 'seo', label: 'Page SEO', text: 'Titles, descriptions and share images for the site\'s pages.', href: '/marketing/seo' },
  { key: 'coupons', label: 'Coupons', text: 'Make and edit discount codes, and switch them on or off.', href: '/marketing/coupons' },
  { key: 'qr-campaigns', label: 'QR coupons', text: 'QR codes for posts and posters: people scan, get a personal coupon, and you see who bought.', href: '/qr-coupons' },
  { key: 'campaigns', label: 'Campaigns', text: 'Festive and member campaigns: go live or off, results, limits and dates. The discount ladders and invite lists are on RV web.', href: '/marketing/campaigns' },
  { key: 'spin', label: 'Spin to win', text: 'Spin campaigns, prizes, stock and the live odds — publish, switch off, clone.', href: '/marketing/spin' },
  { key: 'promo-banners', label: 'Promo banners', text: 'The offer strip across the top of the website — make, edit, switch on or off.', href: '/marketing/banners' },
  { key: 'festival-theme', label: 'Festival theme', text: 'Diwali, Black Friday or Christmas look — choose it, set its dates, switch it on or off.', href: '/marketing/festival' },
  { key: 'leads', label: 'Leads', text: 'Every enquiry from the website and where each one is up to: claim them, change status and log contacts.', href: '/marketing/leads' },
  { key: 'instagram-autodm', label: 'Instagram auto-DM', text: 'People who comment a keyword on our reels get your message and link by DM, and become GTM leads.', href: '/marketing/instagram' },
  { key: 'consultation', label: 'Consultations', text: 'Specialist consultation requests from the website.', href: '/marketing/consultations' },
  { key: 'customer-messages', label: 'Messages sent to customers', text: 'Every email and WhatsApp message to a customer — sent, failed or not sent, and why. Check the failed ones each day.', href: '/customer-messages' },
  { key: 'site-errors', label: 'Website errors', text: 'Customers whose payment failed or whose job application upload failed, with examples of each.', href: '/site-errors' },
];

/** RV web admin/coupons `describe`: what the code gives, in words. Prints the server's saved values. */
export function couponLine(c: Pick<Coupon, 'type' | 'value' | 'maxDiscountAmount'>): string {
  if (c.type === 'percentage') return `${c.value}% off${c.maxDiscountAmount ? ` (max ₹${c.maxDiscountAmount})` : ''}`;
  if (c.type === 'fixed') return `₹${c.value} off`;
  return 'Free shipping';
}

/** "41 used of 300" / "212 used". */
export function couponUsage(c: Pick<Coupon, 'usedCount' | 'usageLimit'>): string {
  return c.usageLimit ? `${c.usedCount} used of ${c.usageLimit}` : `${c.usedCount} used`;
}

export const BANNER_STATE: Record<BannerState, { label: string; tone: 'ok' | 'warn' | 'grey' | 'info' }> = {
  live: { label: 'On the website now', tone: 'ok' },
  off: { label: 'Off', tone: 'grey' },
  scheduled: { label: 'Scheduled', tone: 'info' },
  ended: { label: 'Ended', tone: 'grey' },
  superseded: { label: 'On, but a newer banner is showing', tone: 'warn' },
};

export const FESTIVAL_NAMES: Record<string, string> = { diwali: 'Diwali', blackfriday: 'Black Friday', christmas: 'Christmas' };

/** RV web festival-theme `statusText`. `live` is the server's; dates only pick the wording. */
export function festivalStatus(t: Pick<FestivalTheme, 'enabled' | 'live' | 'themeKey' | 'startsAt' | 'endsAt'>, now: number = Date.now()): string {
  const name = FESTIVAL_NAMES[t.themeKey] ?? 'The festival theme';
  if (t.live) return `${name} is showing on the website now`;
  if (!t.enabled) return 'Off';
  if (t.startsAt && Date.parse(t.startsAt) > now) return 'On — it starts at the start date';
  if (t.endsAt && Date.parse(t.endsAt) <= now) return 'Ended — switched off automatically';
  return 'Off';
}

/**
 * The body RV web's Save sends, with only the switch changed: the theme and
 * dates go back exactly as the server last sent them.
 */
export function festivalSwitchBody(saved: FestivalTheme, enabled: boolean): FestivalThemeBody {
  return { enabled, themeKey: saved.themeKey || 'diwali', startsAt: saved.startsAt ?? null, endsAt: saved.endsAt ?? null };
}
