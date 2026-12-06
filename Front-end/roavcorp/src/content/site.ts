/**
 * Everything the site says about the company lives in this folder.
 * To change an email, phone number or link, edit it here; every page picks it up.
 */

export const SITE = {
  name: 'Roavcorp',
  url: 'https://roavcorp.com',
  parent: 'Roavion',
  parentUrl: 'https://roavion.com',
  legalName: 'Roavion Automotive Private Limited',
  tagline: 'Technology for the automotive aftermarket.',
  description:
    'Roavcorp is the technology company of the Roavion group. We build the software that automotive brands, suppliers, warehouses and installers run on.',
  city: 'Kochi, Kerala, India',
  address: '9th Floor, Jomer Symphony, Vyttila, Kochi, Kerala, India',
  hours: 'Monday to Saturday, 10:00 – 18:00 IST',
  /** Roavcorp mailboxes don't exist yet, so these use the group's Roavion addresses. */
  emails: {
    general: 'info@roavion.com',
    investors: 'info@roavion.com',
    press: 'info@roavion.com',
    careers: 'careers@roavion.com',
  },
  phone: { display: '+91 98952 57905', tel: '+919895257905', whatsapp: 'https://wa.me/919895257905' },
  linkedin: 'https://www.linkedin.com/company/roavion',
  links: {
    careers: 'https://www.autobacsindia.com/careers',
    press: 'https://www.autobacsindia.com/media',
    news: 'https://roavion.com/news',
    autobacs: 'https://www.autobacsindia.com',
  },
} as const;

export const NAV = [
  { href: '/about', label: 'About' },
  { href: '/brands', label: 'Brands' },
  { href: '/leadership', label: 'Leadership' },
  { href: '/careers', label: 'Careers' },
  { href: '/press', label: 'Press' },
  { href: '/investors', label: 'Investors' },
] as const;

/** Who we build for. */
export const AUDIENCES = [
  { title: 'Automotive brands', line: 'Online stores, catalogues and apps that sell and explain your products properly.' },
  { title: 'Suppliers & distributors', line: 'Order intake, quotes, credit and dues in one place instead of spreadsheets and calls.' },
  { title: 'Warehouses', line: 'Stock, picking, dispatch and courier tracking that the whole team can see live.' },
  { title: 'Dealers & installers', line: 'Bookings, job cards and fitment details, so every product is fitted to one standard.' },
] as const;

/** What we build. Each item is something already running in production for Autobacs India. */
export const CAPABILITIES = [
  {
    title: 'Commerce platforms',
    line: 'Fast online stores with search, vehicle fitment, checkout, payments and order tracking.',
  },
  {
    title: 'Mobile apps',
    line: 'Customer, staff and partner apps for Android and iPhone, built on one shared system.',
  },
  {
    title: 'Order & logistics systems',
    line: 'One order flow across sales, procurement, operations and installers, with pin-code and weight-based shipping.',
  },
  {
    title: 'AI calling & WhatsApp',
    line: 'AI-assisted calling, WhatsApp order updates and support that keep customers informed without them asking.',
  },
  {
    title: 'Team workspaces',
    line: 'Tasks, approvals, attendance, HR and accounts for the people who run the business every day.',
  },
  {
    title: 'Supplier & partner portals',
    line: 'Enquiries, purchase orders, credit and payments shared with the companies you buy from.',
  },
] as const;

/** Our own work: the Autobacs India platform. Figures match the Roavion group site. */
export const CASE_STUDY = {
  name: 'Autobacs India',
  url: 'https://www.autobacsindia.com',
  summary:
    "India's premium store for car aftermarket parts runs entirely on software built by Roavcorp: the website, the customer app, and every staff and partner tool behind each order.",
  stats: [
    { value: '940+', label: 'products online' },
    { value: '35+', label: 'global brands' },
    { value: '45+', label: 'installation partners' },
    { value: 'All India', label: 'delivery coverage' },
  ],
  built: [
    'Online store and customer app',
    'Checkout, payments and order tracking',
    'Staff panel for sales, operations, procurement and accounts',
    'Supplier and installer partner apps',
    'WhatsApp updates and AI-assisted calling',
  ],
} as const;
