/**
 * Catalogue of static, entity-less routes that the admin can manage SEO for via
 * the "Pages SEO" screen. This is the single source of truth for WHICH pages
 * exist and their human label + computed-default copy.
 *
 * Adding a brand-new static page = add a code route + one entry here. Editing
 * the copy that ships when no override is set = edit `defaultTitle` /
 * `defaultDescription` here.
 *
 * `path` is the public route, lowercased to match PageSeo.path. `group` only
 * drives how the admin screen sections the list.
 */
export const STATIC_PAGES = [
  // Core
  { path: '/', label: 'Home', group: 'Core',
    defaultTitle: 'Autobacs India | Premium Automotive Accessories',
    defaultDescription: "Shop premium automotive accessories, body kits, and performance parts from India's trusted auto parts retailer." },

  // Company
  { path: '/about-us', label: 'About Us', group: 'Company',
    defaultTitle: 'About Us',
    defaultDescription: 'We didn’t enter the Indian automotive aftermarket — we built it. Premium parts, custom builds, dealer supply and 42 fitment points across India, since 2015.' },
  { path: '/careers', label: 'Careers', group: 'Company',
    defaultTitle: 'Careers',
    defaultDescription: 'Join the Autobacs India team and help us revolutionize the automotive accessories industry in India.' },
  { path: '/contact', label: 'Contact Us', group: 'Company',
    defaultTitle: 'Contact Us',
    defaultDescription: 'Get in touch with Autobacs India — sales, support, and store enquiries.' },

  // Support
  { path: '/faq', label: 'FAQ', group: 'Support',
    defaultTitle: 'Frequently Asked Questions',
    defaultDescription: 'Answers to common questions about products, orders, shipping, returns, and installation at Autobacs India.' },
  { path: '/shipping', label: 'Shipping', group: 'Support',
    defaultTitle: 'Shipping & Delivery',
    defaultDescription: 'Shipping options, timelines, and nationwide delivery information for Autobacs India orders.' },
  { path: '/returns', label: 'Returns', group: 'Support',
    defaultTitle: 'Returns & Refunds',
    defaultDescription: 'Our return and refund policy for automotive accessories purchased from Autobacs India.' },
  { path: '/warranty', label: 'Warranty', group: 'Support',
    defaultTitle: 'Warranty',
    defaultDescription: 'Warranty coverage and claims for products purchased from Autobacs India.' },
  { path: '/track', label: 'Track Order', group: 'Support',
    defaultTitle: 'Track Your Order',
    defaultDescription: 'Track the status of your Autobacs India order in real time.' },
  { path: '/help', label: 'Help', group: 'Support',
    defaultTitle: 'Help Centre',
    defaultDescription: 'Help and support resources for shopping with Autobacs India.' },

  // Legal
  { path: '/privacy', label: 'Privacy Policy', group: 'Legal',
    defaultTitle: 'Privacy Policy',
    defaultDescription: 'How Autobacs India collects, uses, and protects your personal information.' },
  { path: '/terms', label: 'Terms & Conditions', group: 'Legal',
    defaultTitle: 'Terms & Conditions',
    defaultDescription: 'The terms and conditions governing use of the Autobacs India website and services.' },

  { path: '/pre-order-terms', label: 'Pre-Order Terms', group: 'Legal',
    defaultTitle: 'Pre-Order Terms',
    defaultDescription: 'The terms for pre-ordering a product from Autobacs India: the 40% token, price lock, balance payment, cancellation and delivery dates.' },

  // Catalogue & content
  { path: '/offers', label: 'Offers', group: 'Catalogue',
    defaultTitle: 'Offers & Deals',
    defaultDescription: 'Current deals and discounted prices on automotive accessories, body kits and performance parts at Autobacs India.' },
  { path: '/super-cars', label: 'Supercars', group: 'Catalogue',
    defaultTitle: 'Supercar Upgrades',
    defaultDescription: 'Essential upgrades for supercar owners — performance exhausts, suspension, brakes, aerodynamics and interior work from Autobacs India.' },
  { path: '/consultation', label: 'Consultation', group: 'Company',
    defaultTitle: 'Book a Consultation',
    defaultDescription: 'Build your upgrade profile and get a personalised consultation from the Autobacs India team on parts, fitment and custom builds.' },
  { path: '/partnership', label: 'Become a Partner', group: 'Company',
    defaultTitle: 'Become a Partner — Garages, Workshops & Dealers',
    defaultDescription: 'Partner with Autobacs India: dealer support, sourcing help, stock visibility, fast dispatch, genuine manufacturer-backed products, warranty and installation guidance. Apply in two minutes.' },
  { path: '/affiliates', label: 'Affiliate Program', group: 'Company',
    defaultTitle: 'Affiliate Program',
    defaultDescription: 'Earn commission promoting Autobacs India. Share your link or code, your audience saves on car accessories and performance parts, and you get paid on every delivered order.' },
  { path: '/affiliates/terms', label: 'Affiliate Terms', group: 'Legal',
    defaultTitle: 'Affiliate Programme Terms',
    defaultDescription: 'The terms of the Autobacs India affiliate programme — how commission is earned and paid, the payout cycle, tax deducted at source, and how the arrangement can be ended.' },
  { path: '/media', label: 'Press & Media', group: 'Company',
    defaultTitle: 'Press & Media',
    defaultDescription: 'Autobacs India in the press — coverage of our $1M revenue milestone, structured import model and the premium automotive aftermarket.' },
  { path: '/blog/gallery', label: 'Photo Gallery', group: 'Content',
    defaultTitle: 'Photo Gallery',
    defaultDescription: 'Photographs of completed builds, fitment work and premium automotive accessories from Autobacs India.' },
  { path: '/installers', label: 'Find an Installer', group: 'Catalogue',
    defaultTitle: 'Find an Installer Near You',
    defaultDescription: 'Find an Autobacs India fitting partner near you. Map of installers across India with directions, phone and WhatsApp — get your car accessories professionally fitted.' },
  { path: '/blog/videos', label: 'Videos', group: 'Content',
    defaultTitle: 'Videos',
    defaultDescription: 'Video walkthroughs of builds, product fitment and premium automotive accessories from Autobacs India.' },
];

/** Quick lookup by normalized path. */
export const STATIC_PAGE_BY_PATH = new Map(
  STATIC_PAGES.map((p) => [p.path.toLowerCase(), p])
);

export default STATIC_PAGES;
