/**
 * Pre-Order Terms: the text itself, as data.
 *
 * One copy feeds the /pre-order-terms page and the booking consent box, and
 * preOrderTerms.test.ts checks every clause against the committed snapshot
 * docs/legal/preOrderTerms-<version>.md, which is the record of what a customer
 * accepted. Any change of substance needs a new version in
 * Back-end/server/config/legalDocuments.js, its mirror (legalVersions.ts), a new
 * snapshot, and a Redis/CDN purge.
 *
 * `**bold**` is the only markup. The document's footnote star is written † so it cannot
 * be read as markup.
 *
 * Differences from the owner's v1.0 document, all owner-approved 2026-12-30:
 *   5.4, 6.1, 9.3, 10.3  refunds take 5 to 9 business days, as on /returns (was 3 to 5)
 *   6.1                  the 2-hour cancellation refund is full (was less gateway charges)
 *   10.2                 damage is reported within 7 days, as on /returns (was 4)
 *   3.1, 5.1             we approve the booking before any payment is taken
 *   5.1, 5.3             token 50%, balance 50% (were 40% and 60%); we close an unpaid booking, it does not lapse by itself
 *   6.1                  the 2 hours run from paying the token (was from placing the pre-order)
 *   9.3, 9.4             an expected date beyond 120 days is itself the refund date, and fixed
 *   12.1                 enterprise = a valid GSTIN only, as in /terms section 21
 */

/** The number customers see. The ISO date in legalVersions.ts is what orders record. */
export const PREORDER_TERMS_LABEL = '1.1';

/** Mirror of Back-end/server/config/preOrder.js TOKEN_PERCENT; preOrderTerms.test.ts compares them. */
export const PREORDER_TOKEN_PERCENT = 50;

/** The rule in plain words, shown wherever a customer is about to pay or owes the balance. */
export const PREORDER_PLAIN_RULE =
  'You pay 50% now and the other 50%, plus freight, when your product is ready to dispatch. '
  + 'If you do not pay the balance on time, you lose the 50% you already paid.';

export interface PreOrderClause { n: string; text: string }
export interface PreOrderSection { heading: string; clauses: PreOrderClause[] }

export const PREORDER_TERMS_INTRO =
  'These Pre-Order Terms apply to every product listed as available for pre-order or pre-booking on autobacsindia.com, and to any Autobacs India pre-booking campaign, from time to time.';

export const PREORDER_TERMS: readonly PreOrderSection[] = [
  {
    heading: '1. Scope and Precedence',
    clauses: [
      { n: '1.1', text: 'These Pre-Order Terms apply to any product listed as available for pre-order or pre-booking on autobacsindia.com, and to any product booked in advance of stock availability through any Autobacs India campaign form, lead form or sales channel. They apply automatically to every such product for so long as it is offered on a pre-order basis, without the need for separate notice.' },
      { n: '1.2', text: 'These Pre-Order Terms are supplemental to the Autobacs India Terms and Conditions at autobacsindia.com/terms ("Main Terms"). Where these Pre-Order Terms conflict with the Main Terms, **these Pre-Order Terms prevail** in respect of the pre-ordered product. All other provisions of the Main Terms — including Section 10 (Intellectual Property), Section 14 (Limitation of Liability), Section 15 (Indemnification) and Section 21 (Enterprise / Commercial Purchases) — continue to apply in full.' },
      { n: '1.3', text: 'Capitalised terms not defined here carry the meaning given in the Main Terms.' },
    ],
  },
  {
    heading: '2. Nature of a Pre-Order',
    clauses: [
      { n: '2.1', text: 'A pre-order is an **advance booking against future stock**. The product is not held in inventory at the time of booking. Autobacs India sources the product from the manufacturer against confirmed customer bookings.' },
      { n: '2.2', text: 'On confirmation of your booking, the unit is procured to order and allocated against your name with the manufacturer. **That allocation cannot be reversed, resold at par, or held as open stock.** This is the basis on which clauses 5 and 6 operate.' },
      { n: '2.3', text: 'Pre-orders are accepted on a first-paid, first-allocated basis against a limited allocation. Consistent with Section 7 of the Main Terms, order acceptance remains at our sole discretion, and we may close, pause or withdraw any pre-order campaign at any time.' },
    ],
  },
  {
    heading: '3. Confirmation of Booking',
    clauses: [
      { n: '3.1', text: 'Your booking is confirmed only when (a) Autobacs India has approved your booking request, (b) the Token Amount is received in full, and (c) Autobacs India issues a written Pre-Order Confirmation carrying a Booking ID. **No payment is taken before we approve.** A payment receipt, cart confirmation or lead-form submission alone does not constitute a confirmed booking.' },
      { n: '3.2', text: 'The Pre-Order Confirmation records the price, the Token Amount, your declared vehicle details, and the version of these Pre-Order Terms applicable to your booking.' },
    ],
  },
  {
    heading: '4. Price Lock',
    clauses: [
      { n: '4.1', text: 'In line with Section 6 of the Main Terms, all prices are quoted in Indian Rupees and are **inclusive of applicable GST**.' },
      { n: '4.2', text: 'The price stated in your Pre-Order Confirmation is **locked** for your booking. It will not be revised on account of foreign exchange movement, freight cost, or manufacturer price increase.' },
      { n: '4.3', text: 'Statutory changes are the sole exception. Any increase in customs duty, GST or other government levy notified after your booking date will be passed on at actuals, supported by documentation.' },
    ],
  },
  {
    heading: '5. Token Amount — Non-Refundable',
    clauses: [
      { n: '5.1', text: 'The Token Amount (the 50% advance) is **50% (fifty per cent) of the order value**, payable after we approve your booking and **adjusted in full against the final invoice**.' },
      { n: '5.2', text: 'Save as provided in clauses 5.4, 6.1 and 9, the **Token Amount is non-refundable, non-transferable and non-negotiable.**' },
      { n: '5.3', text: 'The balance (the remaining 50% of the order value, together with any charges under clause 8) is payable within **7 days** of the dispatch-ready intimation. **Dispatch commences only on receipt of the balance in full.** If the balance is not received within that period, we may close the booking, in which case the Token Amount is forfeited and not refunded, and the allocated unit is released to the next customer in queue.' },
      { n: '5.4', text: 'The Token Amount is refunded in full, to the original payment method within **5 to 9 business days**, only where **Autobacs India is unable to fulfil the booking** — including manufacturer discontinuation, import restriction, allocation failure, or withdrawal of the campaign before your unit is allocated.' },
    ],
  },
  {
    heading: '6. Cancellation',
    clauses: [
      { n: '6.1', text: 'The two-hour cancellation window under Section 7 of the Main Terms applies to pre-orders. A pre-order may be cancelled within **2 hours** of paying the Token Amount, for a full refund to the original payment method within **5 to 9 business days**.' },
      { n: '6.2', text: '**After that window, a pre-order cannot be cancelled.** Change of mind, change or sale of the vehicle, financing decline, delay within the estimated delivery window, or incorrect variant selection by the customer are not grounds for cancellation or refund.' },
      { n: '6.3', text: 'Where the customer nominates a substitute purchaser or an alternative product of equal or higher value, Autobacs India may — at its sole discretion and before the dispatch-ready intimation — permit a one-time transfer of the booking. This is a concession, not an entitlement.' },
    ],
  },
  {
    heading: '7. Vehicle Details and Fitment',
    clauses: [
      { n: '7.1', text: 'You must declare the make, model, variant, year of manufacture and any existing modification of your vehicle at the time of booking. The unit is procured against the details you supply.' },
      { n: '7.2', text: '**Incorrect fitment arising from incorrect vehicle details supplied by you is not a ground for cancellation, refund, return or exchange.**' },
      { n: '7.3', text: 'Product images, colours, finishes and specifications are indicative. The manufacturer may make minor changes to specification, finish, componentry or packaging without notice. Such changes do not constitute a defect. Bundle kits are sold as a single unit; individual components cannot be substituted, deleted or separately refunded.' },
    ],
  },
  {
    heading: '8. Shipping and Other Charges',
    clauses: [
      { n: '8.1', text: 'Consistent with Section 8 of the Main Terms, shipping is within India only.' },
      { n: '8.2', text: 'Unless expressly included in the campaign price, **freight, insurance, handling and door-delivery charges are billed separately at actuals** and are payable together with the balance amount prior to dispatch.' },
      { n: '8.3', text: 'Storage of a dispatch-ready unit beyond the 7-day balance payment period at clause 5.3, at your request, is at your risk and at Autobacs India\'s discretion.' },
    ],
  },
  {
    heading: '9. Delivery Timelines and Force Majeure',
    clauses: [
      { n: '9.1', text: 'Consistent with Section 8 of the Main Terms, delivery times are **estimates and not guaranteed**. Pre-order timelines depend on the manufacturer\'s production schedule, international freight, port handling and customs clearance.' },
      { n: '9.2', text: 'Autobacs India is not liable for delay or non-delivery caused by events beyond its reasonable control, including manufacturer shutdown, shipping or port disruption, customs delay, change in import policy, strike, natural disaster, epidemic, war or governmental action. Delivery timelines stand extended by the duration of the event, and such delay does not entitle you to cancellation, refund of the Token Amount, or compensation.' },
      { n: '9.3', text: '**Outer Delivery Date.** If the product has not been dispatched within **120 days**† of the Pre-Order Confirmation, you may cancel your booking and receive a full refund of all amounts paid, to the original payment method, within **5 to 9 business days**. Where the expected date shown to you before you paid is more than 120 days after the Pre-Order Confirmation, **that expected date is the Outer Delivery Date instead**, and it does not move if we later give you a new expected date. This is your sole remedy for delay.' },
      { n: '9.4', text: '† **The 120-day period stands extended by the duration of any event described in clause 9.2.** Where such an event occurs, Autobacs India will notify you of the event and the revised Outer Delivery Date. The refund right at clause 9.3 arises only on expiry of the Outer Delivery Date as so extended. This clause and clause 9.2 do not extend an Outer Delivery Date that is the expected date shown to you before you paid.' },
      { n: '9.5', text: 'The time allowed under clause 9.3 further excludes any period of delay attributable to you, including any period between the dispatch-ready intimation and receipt of the balance under clause 5.3.' },
      { n: '9.6', text: 'The right at clause 9.3 must be exercised in writing within 15 days of the Outer Delivery Date. If not exercised within that period, the booking continues on these Pre-Order Terms and the Token Amount remains non-refundable under clause 5.2.' },
    ],
  },
  {
    heading: '10. Damage, Shortage or Wrong Item',
    clauses: [
      { n: '10.1', text: 'Risk passes on delivery. Title passes on receipt of full payment.' },
      { n: '10.2', text: 'Any damage in transit, shortage, or wrong or defective item must be reported within **7 days** of delivery, supported by an unedited unboxing video commencing before the outer packaging is opened, together with photographs of the outer packaging and the product.' },
      { n: '10.3', text: 'Where a claim under clause 10.2 is accepted, Autobacs India will replace the item or refund to the original payment method within **5 to 9 business days**, at its option.' },
    ],
  },
  {
    heading: '11. Warranty',
    clauses: [
      { n: '11.1', text: 'Products carry the **manufacturer\'s warranty only**, on the manufacturer\'s terms and for the manufacturer\'s stated period. Autobacs India facilitates warranty claims; it does not extend, enhance or underwrite them.' },
      { n: '11.2', text: 'Warranty is void on modification of the supplied product, use outside the manufacturer\'s specified load and application limits, accident damage, and normal wear items.' },
      { n: '11.3', text: 'Section 14 of the Main Terms applies. Autobacs India\'s aggregate liability in respect of any booking is limited to the amount actually paid by you for that booking.' },
    ],
  },
  {
    heading: '12. Individual and Enterprise Buyers',
    clauses: [
      { n: '12.1', text: 'Where a valid GSTIN registered to the buyer is supplied at booking, the booking is an **Enterprise / Commercial Purchase** governed by Section 21 of the Main Terms, and the buyer is not a "consumer" under the Consumer Protection Act, 2019.' },
      { n: '12.2', text: 'All other bookings are Individual purchases. Nothing in these Pre-Order Terms limits the statutory rights available to an Individual buyer under applicable Indian law.' },
    ],
  },
  {
    heading: '13. Governing Law and Dispute Resolution',
    clauses: [
      { n: '13.1', text: 'These Pre-Order Terms are governed by the laws of India.' },
      { n: '13.2', text: 'Consistent with Section 17 of the Main Terms: for **Individual** bookings, disputes are subject to the jurisdiction of the courts and statutory consumer authorities having jurisdiction under applicable Indian law. For **Enterprise / Commercial** bookings, disputes are referred to arbitration with the seat and venue at **Ernakulam, Kerala**, and the courts at Ernakulam have exclusive jurisdiction.' },
    ],
  },
  {
    heading: '14. Acceptance and Changes',
    clauses: [
      { n: '14.1', text: 'Payment of the Token Amount constitutes acceptance of these Pre-Order Terms in full.' },
      { n: '14.2', text: 'The version of these Pre-Order Terms in force on the date of your Pre-Order Confirmation governs your booking. Autobacs India may amend these Pre-Order Terms for future bookings without prior notice, consistent with Section 18 of the Main Terms.' },
      { n: '14.3', text: 'These Pre-Order Terms, together with your Pre-Order Confirmation and the Main Terms, constitute the entire agreement in respect of your booking. No verbal assurance by any employee, dealer, workshop or agent varies these terms unless confirmed in writing by Autobacs India.' },
    ],
  },
  {
    heading: '15. Contact',
    clauses: [
      { n: '15.1', text: 'Roavion Automotive Pvt. Ltd. (Autobacs India), Vyttila, Ernakulam, Kochi, Kerala. Contact details as published at autobacsindia.com/terms (Section 19).' },
    ],
  },
];

/** Shown in full above the mandatory, unticked checkbox on the booking page. */
export const PREORDER_CONSENT =
  'By placing this pre-order I confirm that I have read and accept the Pre-Order Terms, which apply in addition to the Autobacs India Terms and Conditions. '
  + 'I understand this is an advance booking against future stock and that my unit is procured to order and allocated against my booking with the manufacturer. '
  + 'The price in my Pre-Order Confirmation is locked and inclusive of GST, and will not be revised for foreign exchange, freight or manufacturer price movement; only statutory changes in customs duty, GST or other government levies notified after my booking date will be passed on at actuals. '
  + 'The Token Amount is 50% of the order value and is adjusted in full against my final invoice. '
  + 'I may cancel within 2 hours of paying the Token Amount for a full refund, processed in 5 to 9 business days; **after that window my pre-order cannot be cancelled and the Token Amount is non-refundable, non-transferable and non-negotiable**. '
  + 'The balance is payable within 7 days of the dispatch-ready intimation and dispatch begins only on receipt of the balance in full; if it is not paid within that period, my booking lapses and the Token Amount stands forfeited. '
  + 'Freight, insurance, handling and door-delivery charges are billed separately at actuals and payable before dispatch. '
  + 'I confirm the vehicle make, model, variant and year declared by me are correct, and accept that incorrect fitment arising from incorrect details supplied by me is not refundable. '
  + 'Delivery timelines are estimates and stand extended by events outside Autobacs India\'s reasonable control, including manufacturer delay, shipping or port disruption, customs clearance or change in import policy, and such delay does not entitle me to cancellation, refund or compensation. '
  + 'If my product is not dispatched within 120 days of confirmation — that period extending for any such event, and excluding any delay caused by me — or by a later expected date shown to me before I paid, I may cancel in writing within the following 15 days for a full refund. '
  + 'Any damage, shortage or wrong item must be reported within 7 days of delivery with an unedited unboxing video.';

export const PREORDER_CHECKBOX_LABEL = 'I have read and accept the Pre-Order Terms and Conditions.';
