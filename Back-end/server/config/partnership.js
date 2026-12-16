/**
 * Partnership applications (POST /api/v1/partnership) — garages, workshops,
 * dealers and retailers asking to partner with Autobacs India.
 *
 * NOT the Partner app (/partner, supplier self-service). An application here is a
 * B2B sales lead: it lands on the GTM leads sheet as a `partner_application`
 * signal, the same CRM every other website lead goes to.
 *
 * The frontend form mirrors these values (Front-end/web/src/lib/partnership.ts);
 * the server is the authority, the client copy only drives the dropdown.
 */

export const PARTNER_BUSINESS_TYPES = Object.freeze({
  garage: 'Garage',
  workshop: 'Workshop',
  dealer: 'Dealer',
  retailer: 'Retailer',
  other: 'Other',
});

export const PARTNER_LIMITS = Object.freeze({
  businessName: 120,
  contactName: 80,
  city: 60,
  state: 60,
  interests: 300,
  message: 1000,
  maxYears: 100,
});

// A repeat POST carrying the same submissionId inside this window is the same
// application (double click, a retried request) and is answered without a second
// lead write.
export const PARTNER_SUBMISSION_DEDUPE_SEC = 24 * 60 * 60;
