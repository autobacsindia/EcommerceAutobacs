/**
 * The site's FAQ, as data.
 *
 * Three readers share it: the /faq page, its FAQPage JSON-LD, and the help bot
 * (lib/help/intents.ts, which finds answers by a fragment of the QUESTION — keep
 * those wordings when editing). A shipping threshold or a return window stated
 * two ways on one site is worse than not stating it at all, so every answer
 * here repeats only what another page or the checkout already commits to:
 *
 *   • cancellation  — app/terms ("7. Orders and Cancellations")
 *   • refund timing — app/returns (inspection, then 5–9 business days)
 *   • return policy — RETURN_POLICY_SUMMARY (lib/constants.ts)
 *   • delivery      — charged at checkout (or free), never at the door (checkout sends
 *                     shippingCost: 0, so nothing is charged online);
 *                     standard times as app/shipping states them
 *
 * Short FAQ strips on other pages (cancel screen, cart, product page…) pick questions
 * from this list by id — see FAQ_PLACES at the bottom. Never type an answer on a page.
 *
 * `links` send the shopper to the page that does the thing the answer
 * describes — the FAQ is a signpost, not a dead end.
 */
import {
  RETURN_POLICY_QUESTION, RETURN_POLICY_SUMMARY, RETURN_WINDOW_DAYS, RETURN_WINDOW_DAYS_OURS, UNBOXING_VIDEO_RULE,
} from '@/lib/constants';
import { supportHoursText } from '@/lib/supportHours';
import { SUPPORT_EMAIL, SUPPORT_PHONE_DISPLAY } from '@/lib/contactInfo';

export interface FaqLink {
  label: string;
  /** A site path, or an absolute URL (opens in a new tab). */
  href: string;
}

export interface Faq {
  /**
   * Stable name for this question, used by FAQ_PLACES and to count "Was this helpful?"
   * votes. Reword the question freely, but never rename or reuse an id. A new id must
   * also go in Back-end/server/config/helpfulFeedback.js (a test compares the two).
   */
  id: string;
  question: string;
  answer: string;
  links?: FaqLink[];
}

export interface FaqCategory {
  /** Anchor on /faq (`/faq#shipping`), so other pages and the bot can link a section. */
  id: string;
  title: string;
  faqs: Faq[];
}

export const FAQ_CATEGORIES: FaqCategory[] = [
  {
    id: 'ordering',
    title: 'Ordering & Payment',
    faqs: [
      {
        id: 'place-order',
        question: 'How do I place an order?',
        answer: 'Find your part using search or "Select your vehicle", add it to your cart and go to checkout. Enter your delivery address, pay securely, and you will get an email confirming your order.',
        links: [{ label: 'Browse products', href: '/products' }, { label: 'Go to cart', href: '/cart' }],
      },
      {
        id: 'payment-methods',
        question: 'What payment methods do you accept?',
        answer: 'Credit and debit cards, UPI, net banking and EMI — all through Razorpay\'s secure checkout. If our sales team creates your order, you can also pay by bank transfer or UPI QR.',
      },
      {
        id: 'card-safety',
        question: 'Is it safe to use my credit card on your website?',
        answer: 'Yes. Payments are handled entirely by Razorpay, a PCI-DSS compliant payment gateway. Your card details go straight to Razorpay — we never see or store them.',
      },
      {
        id: 'emi',
        question: 'Can I buy on EMI?',
        answer: 'Yes. Product pages show EMI plans from your bank ("EMI from ₹X/month"), and you choose one at checkout. The EMI loan and its interest are with your bank, not with us.',
        links: [{ label: 'Browse products', href: '/products' }],
      },
      {
        id: 'cancel-order',
        question: 'Can I change or cancel my order after placing it?',
        answer: 'You can cancel any time before your order ships. Open it in "My Orders" and choose Cancel Order, or contact our customer service team. Some custom-made, made-to-order or installation products cannot be cancelled once payment is confirmed. After an item has shipped it cannot be cancelled, but our return policy applies. To change something in your order, contact us.',
        links: [{ label: 'My orders', href: '/orders' }, { label: 'Contact us', href: '/contact' }, { label: 'Terms & conditions', href: '/terms' }],
      },
      {
        id: 'cancel-after-dispatch',
        question: 'Can I cancel after my order has shipped?',
        answer: 'No. Once a parcel is with the courier it cannot be cancelled. When it arrives, you can ask to return it under our return policy.',
        links: [{ label: 'Return policy', href: '/returns' }],
      },
      {
        id: 'cancel-part-shipped',
        question: 'Part of my order has shipped. Can I cancel the rest?',
        answer: 'Usually, yes. Open the order in "My Orders" and cancel the items that have not shipped yet. The parcel already on its way will still be delivered. If the page does not let you cancel, contact us and our team will check.',
        links: [{ label: 'My orders', href: '/orders' }, { label: 'Contact us', href: '/contact' }],
      },
    ],
  },
  {
    id: 'shipping',
    title: 'Shipping & Delivery',
    faqs: [
      {
        id: 'delivery-times',
        question: 'What are your shipping options and delivery times?',
        answer: 'We deliver across India through trusted courier partners such as Delhivery. General delivery is 7–10 days, up to 15 days for heavy goods. We keep you updated throughout.',
        links: [{ label: 'Shipping & delivery', href: '/shipping' }],
      },
      {
        id: 'shipping-cost',
        question: 'How much does shipping cost?',
        answer: "Delivery depends on the parcel's size and weight and your PIN code. Any delivery fee is listed in your cart and at checkout before you pay, and paid with your order. Nothing is collected at your door.",
      },
      {
        id: 'international',
        question: 'Do you ship internationally?',
        answer: 'Not at the moment — we deliver within India only.',
      },
      {
        id: 'track-order',
        question: 'How can I track my order?',
        answer: 'When your order is dispatched you receive the courier name and tracking number. You can follow every update — picked up, in transit, out for delivery — under "My Orders", or on our Track Order page without signing in.',
        links: [{ label: 'My orders', href: '/orders' }, { label: 'Track an order', href: '/track' }],
      },
      {
        id: 'missed-delivery',
        question: 'What happens if I miss the delivery?',
        answer: 'The courier tries again within 2 business days. If that also fails, your parcel is held at the courier\'s local facility for 7 days. After that it comes back to us, and we refund you minus the return shipping cost.',
        links: [{ label: 'Shipping & delivery', href: '/shipping' }, { label: 'Track an order', href: '/track' }],
      },
    ],
  },
  {
    id: 'returns',
    title: 'Returns, Refunds & Warranty',
    faqs: [
      {
        id: 'return-policy',
        question: RETURN_POLICY_QUESTION,
        answer: RETURN_POLICY_SUMMARY,
        links: [{ label: 'Read the return policy', href: '/returns' }],
      },
      {
        id: 'return-item',
        question: 'How do I return an item?',
        answer: 'Sign in, open "My Orders", choose the order and tap "Return". Pick the items and the reason, and add your unboxing video and at least one photo. Every return or replacement needs the unboxing video: one continuous, unedited video of opening the parcel, starting with the sealed package and shipping label in view. You can also call or WhatsApp us and our team raises it for you. Once we approve the request, we arrange the pickup.',
        links: [{ label: 'My orders', href: '/orders' }, { label: 'Return policy', href: '/returns' }],
      },
      {
        id: 'return-our-fault',
        question: 'What if the item is wrong, damaged or faulty?',
        answer: `Raise a return within ${RETURN_WINDOW_DAYS_OURS} days of delivery, with your unboxing video and at least one photo. When the fault is ours, we pay for the pickup and refund everything: what you paid for the item, its share of the delivery charge, and any installation charge on your bill for it.`,
        links: [{ label: 'My orders', href: '/orders' }, { label: 'Return policy', href: '/returns' }],
      },
      {
        id: 'return-own-reason',
        question: 'Can I return an item if I changed my mind?',
        answer: `Yes, within ${RETURN_WINDOW_DAYS} days of delivery, if the item is unused, not installed and in its original box with everything that came with it. The real cost of the pickup is deducted, and the original delivery charge and any installation charge are not refunded. Some items, such as electrical items once installed and custom-made items, cannot be returned for this reason.`,
        links: [{ label: 'See what cannot be returned', href: '/returns' }],
      },
      {
        id: 'unboxing-video',
        question: 'Do I need an unboxing video?',
        answer: `Yes. ${UNBOXING_VIDEO_RULE}`,
        links: [{ label: 'Return policy', href: '/returns' }],
      },
      {
        id: 'refund-time',
        question: 'How long does it take to process a refund?',
        answer: 'When the returned item reaches our warehouse we inspect it, and once it passes, the refund is sent to your original payment method and usually reaches you in 5 to 9 business days. How soon it shows in your account then depends on your bank.',
        links: [{ label: 'Return policy', href: '/returns' }],
      },
      {
        id: 'refund-method',
        question: 'Where will my refund go?',
        answer: 'To the payment method you used: card, UPI or net banking. Orders paid by bank transfer or cash are refunded by bank transfer. We do not offer store credit or a wallet.',
        links: [{ label: 'Return policy', href: '/returns' }],
      },
      {
        id: 'different-product',
        question: 'Can I swap my item for a different product?',
        answer: 'There is no direct swap. Return the item under our return policy, and our team will help you choose the other product, which you place as a new order.',
        links: [{ label: 'Return policy', href: '/returns' }, { label: 'Contact us', href: '/contact' }],
      },
      {
        id: 'warranty-cover',
        question: 'What is covered under warranty?',
        answer: 'Products carry the manufacturer\'s warranty against material failures and premature component failure under normal use. It does not cover damage from misuse, accidents, or modifications to the product.',
        links: [{ label: 'Warranty details', href: '/warranty' }],
      },
      {
        id: 'warranty-claim',
        question: 'How do I make a warranty claim?',
        answer: 'Contact our support team with your order number and tell us what has gone wrong. The warranty period depends on the product, so please check the papers that came with it.',
        links: [{ label: 'Contact support', href: '/contact' }, { label: 'Warranty details', href: '/warranty' }],
      },
    ],
  },
  {
    id: 'products',
    title: 'Products, Fitment & Installation',
    faqs: [
      {
        id: 'genuine',
        question: 'Are all products genuine?',
        answer: 'Yes. Everything we sell is 100% genuine, sourced from the brands or their authorised distributors.',
      },
      {
        id: 'fitment',
        question: 'How can I be sure a product fits my vehicle?',
        answer: 'Use "Select your vehicle" at the top of the site and we show only parts that fit it. Every product page also lists its compatible vehicles. Still unsure? Ask a specialist and we will confirm the fit before you buy.',
        links: [{ label: 'Shop by vehicle', href: '/vehicles' }, { label: 'Consult a specialist', href: '/consultation' }],
      },
      {
        id: 'installation',
        question: 'Do you offer installation services?',
        answer: 'Yes — we install the accessories we sell. Tell us your car and the part, and we will book the installation with you.',
        links: [{ label: 'Book through a specialist', href: '/consultation' }, { label: 'Contact us', href: '/contact' }],
      },
      {
        id: 'special-part',
        question: 'Can you get a part that is not on the website?',
        answer: 'Often, yes. Tell us your vehicle and what you need, and our team will check with our suppliers.',
        links: [{ label: 'Ask a specialist', href: '/consultation' }],
      },
    ],
  },
  {
    id: 'account',
    title: 'Account & Help',
    faqs: [
      {
        id: 'create-account',
        question: 'How do I create an account?',
        answer: 'Tap "Hello, sign in" at the top, then "Create your Autobacs account". You can also sign in with Google or Facebook.',
        links: [{ label: 'Create an account', href: '/register' }],
      },
      {
        id: 'forgot-password',
        question: 'I forgot my password. How can I reset it?',
        answer: 'On the sign-in page tap "Forgot Password" and enter your email. We send you a link to set a new password.',
        links: [{ label: 'Reset my password', href: '/forgot-password' }],
      },
      {
        id: 'update-details',
        question: 'How do I update my details or delivery address?',
        answer: 'Sign in and open your Profile to change your name, phone number and saved addresses.',
        links: [{ label: 'My profile', href: '/profile' }],
      },
      {
        id: 'contact-us',
        question: 'How do I contact you?',
        // Read each time: the hours change by date.
        get answer() { return `Call or WhatsApp us on ${SUPPORT_PHONE_DISPLAY}, email ${SUPPORT_EMAIL}, or send a message from our Contact page. We are available ${supportHoursText()}.`; },
        links: [{ label: 'Contact us', href: '/contact' }],
      },
    ],
  },
];

/** Flat list, for search. */
export const ALL_FAQS: Faq[] = FAQ_CATEGORIES.flatMap((c) => c.faqs);

/**
 * Which questions each page shows (components/faq/FaqSection.tsx). Two to four, only
 * what a person on that page is likely to ask. Checkout is left out on purpose:
 * nothing there should pull attention away from paying.
 *
 * `cancel-order` and `refund-time` are on the FAQ page only, not on any strip. The owner
 * settled both on 2026-12-30: cancel until it ships, refunds in 5 to 9 business days.
 */
export const FAQ_PLACES = {
  cancel: ['cancel-after-dispatch', 'cancel-part-shipped', 'refund-method'],
  returns: ['return-our-fault', 'return-own-reason', 'unboxing-video', 'refund-method', 'different-product'],
  'return-form': ['unboxing-video', 'return-our-fault', 'return-own-reason'],
  order: ['track-order', 'return-item', 'refund-method'],
  track: ['track-order', 'delivery-times', 'contact-us', 'missed-delivery'],
  cart: ['payment-methods', 'card-safety', 'shipping-cost'],
  shipping: ['delivery-times', 'shipping-cost', 'track-order', 'international', 'missed-delivery'],
  warranty: ['warranty-cover', 'warranty-claim'],
  product: ['fitment', 'genuine', 'return-policy'],
  contact: ['delivery-times', 'track-order', 'return-policy', 'international'],
  help: ['place-order', 'payment-methods', 'fitment', 'delivery-times', 'track-order', 'return-item', 'return-policy', 'forgot-password'],
  requests: ['track-order', 'return-item', 'contact-us'],
} as const satisfies Record<string, readonly string[]>;

export type FaqPlace = keyof typeof FAQ_PLACES;

/** The questions for one page, in order. */
export const faqsFor = (place: FaqPlace): Faq[] =>
  FAQ_PLACES[place].flatMap((id) => ALL_FAQS.find((f) => f.id === id) ?? []);
