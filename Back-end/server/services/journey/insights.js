/**
 * What the figures suggest, in plain words, always with the numbers behind it. Pure.
 *
 * Two kinds, never mixed:
 *   fault    something we recorded going wrong (our error, a declined payment, a search
 *            that found nothing)
 *   pattern  people left and did not say why. The advice is something to try, not a cause.
 *
 * Nothing is said from a handful of people: each rule has a floor.
 */
import { pct } from './report.js';

/** Below this many people at a step, a percentage is noise. */
export const MIN_PEOPLE = 30;
/** Enough people hitting the same fault to be more than one person's phone. */
export const MIN_FAULT_PEOPLE = 3;
const MIN_SEARCHES = 5;
const MIN_CARTS = 10;
const MIN_PAGE_VISITS = 50;
const MIN_DEVICE_PEOPLE = 100;
/** Leaving from these is normal. */
const NORMAL_EXITS = /^\/(order|orders|login|register|privacy|terms|contact|about|careers)(\/|$)/;

const people = (n) => `${n.toLocaleString('en-IN')} ${n === 1 ? 'person' : 'people'}`;
const visits = (n) => `${n.toLocaleString('en-IN')} ${n === 1 ? 'visit' : 'visits'}`;

const FAULT_PLACES = { login: 'logging in', checkout: 'checkout', payment: 'payment' };

export function insightsOf(report) {
  const out = [];
  const add = (key, kind, weight, title, detail, advice) => out.push({ key, kind, weight, title, detail, advice });
  const stage = Object.fromEntries(report.funnel.map((s) => [s.key, s]));
  const type = Object.fromEntries(report.types.map((t) => [t.key, t.people]));
  const { cart, checkout, payment } = stage;

  for (const p of report.problems) {
    if (!p.technical || p.people < MIN_FAULT_PEOPLE) continue;
    add(`fault:${p.kind}:${p.code}`, 'fault', 1000 + p.people,
      `Something broke at ${FAULT_PLACES[p.kind] ?? p.kind} for ${people(p.people)}`,
      `The website recorded the same error (${p.code}) in ${visits(p.visits)}.`,
      'Ask the developer team to look it up in Website errors and fix it first.');
  }

  if (cart.people >= MIN_PEOPLE && type.login_left >= MIN_PEOPLE / 3) {
    const wrong = cart.known?.refused ?? 0;
    add('login', 'pattern', type.login_left,
      `${people(type.login_left)} left at the login page with products in the cart`,
      `${people(cart.people)} added products to the cart. ${type.login_left.toLocaleString('en-IN')} of them (${pct(type.login_left, cart.people)}%) opened the login page and did not log in.${wrong ? ` ${people(wrong)} had a login refused, such as a wrong password.` : ''}`,
      'Consider letting people buy without an account, or making login one tap (Google or a phone code).');
  }
  if (cart.people >= MIN_PEOPLE && type.cart_left / cart.people >= 0.4) {
    add('cart', 'pattern', type.cart_left,
      `${people(type.cart_left)} left products in the cart`,
      `That is ${pct(type.cart_left, cart.people)}% of the ${people(cart.people)} who added something. They did not start checkout.`,
      'Try showing the delivery charge and delivery date on the product page, before the cart.');
  }
  if (checkout.people >= MIN_PEOPLE && checkout.leftPct >= 30) {
    add('checkout', 'pattern', checkout.left,
      `${people(checkout.left)} started checkout and stopped before paying`,
      `${people(checkout.people)} reached checkout and ${people(checkout.continued)} went on to payment.`,
      'Try the checkout yourself on a phone: count the fields, and check when the delivery charge first appears.');
  }
  if (payment.people >= MIN_PEOPLE / 3 && payment.left >= MIN_FAULT_PEOPLE) {
    const { refused = 0, closed = 0 } = payment.known ?? {};
    if (refused >= MIN_FAULT_PEOPLE) {
      add('declined', 'fault', 900 + refused,
        `${people(refused)} had a payment declined and did not buy`,
        `${people(payment.people)} reached payment.`,
        'Check Razorpay for one bank or payment method failing more than the others.');
    }
    add('payment', 'pattern', 500 + payment.left,
      `${people(payment.left)} opened the payment window and did not pay`,
      `${people(payment.people)} reached payment. Of those who did not pay, ${refused} had a payment declined and ${closed} closed the window.`,
      'Send them a new payment link soon (Sales has them under Follow-ups).');
  }

  const empty = report.emptySearches.filter((s) => s.empty >= MIN_SEARCHES).slice(0, 3);
  if (empty.length) {
    add('searches', 'fault', empty.reduce((n, s) => n + s.empty, 0),
      'People search for things and find nothing',
      `${empty.map((s) => `“${s.term}” (${visits(s.empty)})`).join(', ')} showed no products.`,
      'If you sell it, add these words to the product name or description. If not, consider stocking it.');
  }

  const unbought = report.unbought.filter((p) => p.carted >= MIN_CARTS && p.notBought / p.carted >= 0.8).slice(0, 3);
  if (unbought.length) {
    add('products', 'pattern', unbought.reduce((n, p) => n + p.notBought, 0),
      'Some products are often added to the cart but not bought',
      `${unbought.map((p) => `${p.name}: in ${p.carted} carts, bought from ${p.carted - p.notBought}`).join('. ')}.`,
      'Compare their price and delivery charge with other shops, and check that the page says which cars they fit.');
  }

  const exit = report.exitPages.filter((p) => p.visits >= MIN_PAGE_VISITS && p.exitPct >= 70 && !NORMAL_EXITS.test(p.page))
    .sort((a, b) => b.exits - a.exits)[0];
  if (exit) {
    add('exit', 'pattern', exit.exits,
      `Many visits end on ${exit.page}`,
      `${exit.exits.toLocaleString('en-IN')} of the ${visits(exit.visits)} that opened it ended there (${exit.exitPct}%).`,
      'Open it on a phone. Check that it loads quickly and has a clear next step.');
  }

  const device = Object.fromEntries(report.devices.map((d) => [d.key, d]));
  const { mobile, desktop } = device;
  if (mobile?.people >= MIN_DEVICE_PEOPLE && desktop?.people >= MIN_DEVICE_PEOPLE) {
    const [phone, computer] = [pct(mobile.carts, mobile.people), pct(desktop.carts, desktop.people)];
    if (computer > 0 && phone <= computer / 2) {
      add('phones', 'pattern', mobile.people / 10,
        'Phone visitors add to cart much less often than computer visitors',
        `${phone}% on phones (${mobile.carts} of ${people(mobile.people)}) and ${computer}% on computers (${desktop.carts} of ${people(desktop.people)}).`,
        'Go through a product page on a phone and check the Add to cart button is easy to find.');
    }
  }

  return {
    enough: report.totals.visitors >= MIN_PEOPLE,
    needed: MIN_PEOPLE,
    items: out.sort((a, b) => b.weight - a.weight).slice(0, 8).map(({ key, kind, title, detail, advice }) => ({ key, kind, title, detail, advice })),
  };
}
