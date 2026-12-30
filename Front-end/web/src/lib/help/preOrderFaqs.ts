/**
 * The "Pre-orders" FAQ group. HIDDEN until pre-orders are switched on (PREORDER_FLAG in
 * lib/preorder/preOrderSwitch.ts), and kept out of FAQ_CATEGORIES / ALL_FAQS so nothing
 * can pick it up by accident.
 *
 * To add a question, add it to `faqs` below: { id: 'pre-order-…', question, answer, links }.
 * Ids start with "pre-order-". Add the id to
 * Back-end/server/config/helpfulFeedback.js too, so "Was this helpful?" accepts it. Once the switch is on, and
 * only then, the group appears on /faq, in that page's search data and in the help bot.
 *
 * A client component must read it through usePreOrderFaqs(), never import this file: that
 * would put unpublished answers in the page's JavaScript.
 */
import type { FaqCategory } from './faq';

export const PREORDER_FAQ_GROUP: FaqCategory = {
  id: 'pre-orders',
  title: 'Pre-orders',
  faqs: [],
};
