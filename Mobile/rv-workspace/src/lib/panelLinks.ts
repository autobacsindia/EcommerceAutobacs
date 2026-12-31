/**
 * An RV web address ("/team/returns?tab=review") as the screen this person has in the
 * app. The answer always comes from lib/sections.ts, so it can never name a screen the
 * router would refuse; null means it is only on RV web for them. Pure, tested.
 */
import type { Href } from 'expo-router';
import type { Me } from '../api/types';
import { MARKETING_AREAS } from './marketing';
import type { Access } from './roles';
import { sectionsFor } from './sections';

type Who = Pick<Me, 'role' | 'staff'>;

/** RV web page, without /team or /admin → the section(s) that hold it here, best first. */
const SECTION: Record<string, string[]> = {
  approvals: ['approvals'], 'bank-transfers': ['approvals', 'bank-transfers'], calendar: ['calendar'], calls: ['calls'], couriers: ['couriers'],
  customers: ['customers'], decisions: ['queue-decisions'], delays: ['delays'], deliveries: ['queue-deliveries'], 'delivery-fees': ['delivery-fees'],
  'extra-charges': ['extra-charges'], 'extra-received': ['extra-received'], features: ['feature-switches'], 'follow-ups': ['follow-ups'],
  'google-reviews': ['google-reviews'], 'gst-invoices': ['gst-invoices'], handover: ['handover'], 'hot-soup': ['hot-soup'], installers: ['installers'],
  leads: ['leads'], lessons: ['lessons'], members: ['members'], 'meta-leads': ['leads'], 'order-claims': ['order-claims'], orders: ['orders'],
  'orders/delivered': ['orders'], partners: ['partners'], 'past-sales': ['past-sales'], 'pay-later': ['pay-later'], payments: ['payments'],
  'price-calculator': ['price-calculator'], problems: ['problems'], procurement: ['queue-procurement'], questions: ['product-questions'],
  refunds: ['refunds'], 'return-refunds': ['refunds'], returns: ['returns'], 'returns-workflow': ['returns'], 'roav-points': ['roav-points'],
  'roav-points/all': ['roav-points-all'], sales: ['orders'], 'sales-inbox': ['sales-inbox'], 'sales-ratings': ['sales-ratings'],
  'sales-report': ['sales-report'], 'sales/coupons': ['sales-coupons'], 'sales/new': ['quotation-new'], 'sales/pay-first': ['pay-first'],
  'sales/qr-coupons': ['qr-coupons'], 'sales/quotations': ['quotations'], scorecard: ['scorecard'], 'shipping-calculator': ['shipping-calculator'],
  'site-errors': ['site-errors'], sprocket: ['sprocket'], 'supplier-enquiries': ['enquiries'], suppliers: ['suppliers'], 'supplier-ratings': ['supplier-ratings'], support: ['support'],
  training: ['training'], 'whatsapp-chats': ['whatsapp-chats'], marketing: ['marketing'],
};

const pageOf = (href: string) => href.split(/[?#]/)[0].replace(/\/+$/, '');

/** The section that holds an RV web page here, or null. Used to hide guides whose feature is switched off. */
export function panelSection(href: string, access: Access, me: Who) {
  const m = /^\/(?:team|admin)\/(.+)$/.exec(pageOf(href));
  const ids = m ? SECTION[m[1]] ?? [] : [];
  const mine = sectionsFor(access, me);
  for (const id of ids) {
    const s = mine.find((x) => x.id === id);
    if (s) return s;
  }
  return null;
}

export function panelScreen(href: string, access: Access, me: Who): Href | null {
  const page = pageOf(href);
  if (page === '/team' || page === '/admin') return '/';
  if (/^\/(team|admin)\/tasks$/.test(page)) return access.tasks ? '/tasks' : null;
  const area = /^\/team\/marketing\/(.+)$/.exec(page);
  if (area) return access.marketing ? MARKETING_AREAS.find((a) => a.key === area[1])?.href ?? null : null;
  return panelSection(page, access, me)?.href ?? null;
}
