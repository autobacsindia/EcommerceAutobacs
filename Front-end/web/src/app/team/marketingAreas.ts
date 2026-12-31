import { ChartLine, QrCode, BookOpen, Sparkles, Globe, Ticket, Megaphone, Gift, Image as ImageIcon, Target, MessageSquareText, ShoppingBag, Tag, FolderTree, Car, ReceiptText, Bug, Wallet, MailCheck, MessageSquareQuote } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { MARKETING_BASE } from '@/lib/usePanel';

export type MarketingArea = { href: string; label: string; text: string; icon: LucideIcon };

/**
 * The marketing panel's screens — one list for the sidebar and the dashboard.
 * Each is the admin screen re-exported under /team/marketing; the API
 * (adminOrMarketing / canViewAllOrders) allows the same set: deletes stay with
 * the admin, and orders are view + export only.
 */
export const MARKETING_AREAS: MarketingArea[] = [
  // Catalogue: full edit, no delete. Orders: view and export.
  { href: `${MARKETING_BASE}/products`, label: 'Products', text: 'Add and edit products — names, prices, images, stock and SEO.', icon: ShoppingBag },
  { href: `${MARKETING_BASE}/brands`, label: 'Brands', text: 'Brand pages, logos and which products belong to each brand.', icon: Tag },
  { href: `${MARKETING_BASE}/categories`, label: 'Categories', text: 'The category tree, featured categories and their pages.', icon: FolderTree },
  { href: `${MARKETING_BASE}/vehicles`, label: 'Vehicles', text: 'Car makes and models, and which products fit each one.', icon: Car },
  { href: `${MARKETING_BASE}/orders`, label: 'Orders', text: 'Every order with its status, payment, coupon and source. View and export.', icon: ReceiptText },
  { href: `${MARKETING_BASE}/extra-received`, label: 'Extra payments received', text: 'Extra money customers paid outside the website, with screenshot and reason. The head adds it on the order.', icon: Wallet },
  { href: `${MARKETING_BASE}/blog`, label: 'Blog & media', text: 'Write blog posts and news, manage the gallery and videos, approve comments.', icon: BookOpen },
  { href: `${MARKETING_BASE}/seo`, label: 'Page SEO', text: 'Titles, descriptions and share images for the site\'s pages.', icon: Globe },
  { href: `${MARKETING_BASE}/coupons`, label: 'Coupons', text: 'Create discount codes and switch them on or off.', icon: Ticket },
  { href: `${MARKETING_BASE}/qr-campaigns`, label: 'QR coupons', text: 'QR codes for posts and posters: people scan, get a personal coupon, and you see who bought.', icon: QrCode },
  { href: `${MARKETING_BASE}/campaigns`, label: 'Campaigns', text: 'Festive and member campaigns: offers, product tiers and results.', icon: Megaphone },
  { href: `${MARKETING_BASE}/spin`, label: 'Spin to win', text: 'Spin campaigns, prizes and winners.', icon: Gift },
  { href: `${MARKETING_BASE}/promo-banners`, label: 'Promo banners', text: 'The offer strip across the top of the website.', icon: ImageIcon },
  { href: `${MARKETING_BASE}/festival-theme`, label: 'Festival theme', text: 'Diwali, Black Friday or Christmas look, cursor and countdown — on/off with start and end dates.', icon: Sparkles },
  { href: `${MARKETING_BASE}/leads`, label: 'Leads', text: 'Every enquiry from ads and the website, and where each one is up to.', icon: Target },
  { href: `${MARKETING_BASE}/instagram-autodm`, label: 'Instagram auto-DM', text: 'People who comment a keyword on our reels get your message and link by DM, and become GTM leads.', icon: MessageSquareQuote },
  { href: `${MARKETING_BASE}/consultation`, label: 'Consultations', text: 'Specialist consultation requests from the website.', icon: MessageSquareText },
  // Read only: every email / WhatsApp message to a customer, and whether it went.
  { href: `${MARKETING_BASE}/customer-messages`, label: 'Messages sent to customers', text: 'Every email and WhatsApp message to a customer — sent, failed or not sent, and why. Check the failed ones each day.', icon: MailCheck },
  { href: `${MARKETING_BASE}/customer-behaviour`, label: 'Customer behaviour', text: 'What visitors do on the website, where they stop, and what to try.', icon: ChartLine },
  // Read only, payments / checkout / careers only (the API scopes it).
  { href: `${MARKETING_BASE}/site-errors`, label: 'Website errors', text: 'Customers whose payment failed or whose job application upload failed, and why.', icon: Bug },
];
