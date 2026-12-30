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

const TERMS = [{ label: 'Pre-Order Terms', href: '/pre-order-terms' }];

export const PREORDER_FAQ_GROUP: FaqCategory = {
  id: 'pre-orders',
  title: 'Pre-orders',
  faqs: [
    {
      id: 'pre-order-pay',
      question: 'When do I pay for a pre-order?',
      answer: 'We check your booking first. Once it is approved, we send you a link to pay 50%. You pay the remaining 50%, plus freight, when the product is ready, before we dispatch it.',
      links: TERMS,
    },
    {
      id: 'pre-order-balance-unpaid',
      question: 'What if I do not pay the remaining 50% of a pre-order?',
      answer: 'You have 7 days to pay after we tell you the product is ready, and we remind you before the due date. If it is still not paid, the booking can be closed and the 50% advance is not refunded.',
      links: TERMS,
    },
    {
      id: 'pre-order-cancel',
      question: 'Can I cancel a pre-order?',
      answer: 'Yes, within 2 hours of paying the 50% advance, with a full refund. After that you can cancel only if we have not dispatched the product by its last date: 120 days after your booking is confirmed or, if we showed you an expected date later than that before you paid, that date.',
      links: TERMS,
    },
    {
      id: 'pre-order-refund',
      question: 'When do I get my money back for a pre-order?',
      answer: 'You get a full refund if you cancel within 2 hours of paying, if we cannot supply the product, or if we have not dispatched it within 120 days and you ask to cancel within the next 15 days. If the expected date we showed you before you paid is more than 120 days away, that date counts instead of the 120 days, and it does not move if we later give you a new date. Refunds go to the way you paid, within 5 to 9 business days. The terms explain when the 120 days can be extended.',
      links: TERMS,
    },
  ],
};
