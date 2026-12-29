/**
 * What the shared page header shows on each stack screen: the small caps line
 * above the title and the round buttons on the right. One place, so a new screen
 * gets the premium header by adding one line here (or nothing: it still works).
 */
export interface HeaderCopy {
  overline?: string;
  subtitle?: string;
  /** Search and cart buttons. Off on forms and checkout, where they lead away from the task. */
  shop?: boolean;
  /** One short row instead of the tall band: forms, where the keyboard needs the room. */
  short?: boolean;
}

const COPY: Record<string, HeaderCopy> = {
  checkout: { overline: 'Secure checkout', short: true },
  orders: { overline: 'Your account', subtitle: 'Every order, and where it is', shop: true },
  'order/[id]': { overline: 'Your order', shop: true },
  'return/[id]': { overline: 'Returns', short: true },
  profile: { overline: 'Your account', short: true },
  addresses: { overline: 'Your account', short: true },
  saved: { overline: 'Your account', subtitle: 'The parts you want to keep an eye on', shop: true },
  karma: { overline: 'Rewards', subtitle: 'Earned on delivered orders', shop: true },
  'my-reviews': { overline: 'Your account', subtitle: 'What you told other drivers', shop: true },
  'reviews/[productId]': { overline: 'From customers', shop: true },
  'support/index': { overline: 'We are here to help', subtitle: 'Call, WhatsApp or send a message' },
  'support/new': { overline: 'Help and support', short: true },
  'support/[reference]': { overline: 'Help and support', short: true },
  consultation: { overline: 'Talk to a specialist', short: true },
  affiliate: { overline: 'Work with us', short: true },
  business: { overline: 'For GST-registered buyers', short: true },
  track: { overline: 'Delivery', subtitle: 'See where your parcel is now', shop: true },
  'installers/index': { overline: 'Fitting', subtitle: 'Workshops that fit your parts', shop: true },
  'installers/[slug]': { overline: 'Installer' },
  notifications: { overline: 'Your account', subtitle: 'Your orders and stock alerts' },
  settings: { overline: 'Your account', subtitle: 'Make the app yours' },
  'reels/new': { overline: 'Reels', short: true },
  'reels/mine': { overline: 'Reels', subtitle: 'Your videos and how they are doing' },
  'reels/saved': { overline: 'Reels', subtitle: 'The videos you kept' },
};

export const headerCopy = (route: string): HeaderCopy => COPY[route] ?? {};
