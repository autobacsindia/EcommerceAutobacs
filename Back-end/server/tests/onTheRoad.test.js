/**
 * "On the road" — the pure rules (utils/onTheRoad.js) and the email copy.
 * The send itself, the claim and the sweep are in onTheRoadSend.test.js.
 */
import { dueRoadUpdate, roadKey } from '../utils/onTheRoad.js';
import { orderProgressEmail } from '../utils/orderProgressEmail.js';
import { loadCustomerProgressConfig } from '../config/customerProgress.js';

const CFG = loadCustomerProgressConfig({ STAFF_HOLIDAYS: '2026-12-25' });
const ist = (s) => new Date(`${s}+05:30`);
const P1 = '65aaaaaaaaaaaaaaaaaaaaa1';
const P2 = '65aaaaaaaaaaaaaaaaaaaaa2';

// Mon 7 Dec 2026, 11:00 IST. No holiday that week.
const SHIPPED = ist('2026-12-07T11:00:00');
const parcel = (over = {}) => ({
  _id: P1, status: 'shipped', shippedAt: SHIPPED, trackingNumber: 'AWB123',
  carrier: { name: 'Kallada Logistics', trackingUrl: 'https://courier.example/t?awb=AWB123' }, ...over,
});
const order = (over = {}) => ({
  _id: '65bbbbbbbbbbbbbbbbbbbbbb', user: 'u1', status: 'shipped', paymentStatus: 'paid',
  items: [{ name: 'Seat cover' }], shippingAddress: { fullName: 'Rahul Example' },
  shipments: [parcel()], ...over,
});
const due = (o, at, cfg = CFG) => dueRoadUpdate(o, ist(at), cfg)?.entries.map((e) => [e.parcel, e.n]) ?? null;
const sentAt = (at, n = 1, over = {}) => ({ parcel: P1, n, at: ist(at), ...over });
const DUE = '2026-12-09T11:00:00'; // exactly 2 office days after dispatch

describe('timing', () => {
  it('first note after 2 office days, not a minute before', () => {
    expect(due(order(), '2026-12-09T10:59:00')).toBeNull();
    expect(due(order(), DUE)).toEqual([[P1, 1]]);
  });

  it('a Sunday does not count', () => {
    const o = order({ shipments: [parcel({ shippedAt: ist('2026-12-12T11:00:00') })] }); // Saturday
    expect(due(o, '2026-12-14T17:59:00')).toBeNull();
    expect(due(o, '2026-12-15T11:00:00')).toEqual([[P1, 1]]);
  });

  it('a holiday does not count', () => {
    const o = order({ shipments: [parcel({ shippedAt: ist('2026-12-24T11:00:00') })] }); // Thu, Fri is a holiday
    expect(due(o, '2026-12-26T17:59:00')).toBeNull();
    expect(due(o, '2026-12-28T11:00:00')).toEqual([[P1, 1]]);
  });

  it('then every 2 office days, three in all', () => {
    const log = [sentAt(DUE)];
    expect(due(order({ roadUpdates: log }), '2026-12-11T10:59:00')).toBeNull();
    expect(due(order({ roadUpdates: log }), '2026-12-11T11:00:00')).toEqual([[P1, 2]]);
    log.push(sentAt('2026-12-11T11:00:00', 2));
    expect(due(order({ roadUpdates: log }), '2026-12-14T11:00:00')).toEqual([[P1, 3]]);
    log.push(sentAt('2026-12-14T11:00:00', 3));
    expect(due(order({ roadUpdates: log }), '2026-12-18T11:00:00')).toBeNull();
  });

  it('a "delivery details changed" email restarts the clock', () => {
    const o = order({ shipments: [parcel({ deliveryNotice: { sentAt: ist('2026-12-08T15:00:00') } })] });
    expect(due(o, DUE)).toBeNull();
    expect(due(o, '2026-12-10T15:00:00')).toEqual([[P1, 1]]);
  });
});

describe('old backlog', () => {
  it('a parcel already quiet for days gets one note, marked as the last', () => {
    const at = '2026-12-12T11:00:00';
    expect(dueRoadUpdate(order(), ist(at), CFG).entries).toEqual([{ parcel: P1, n: 1, last: true }]);
    expect(due(order({ roadUpdates: [sentAt(at, 1, { last: true })] }), '2026-12-16T11:00:00')).toBeNull();
  });

  it('shipped longer ago than the age limit → nothing', () => {
    expect(due(order(), '2026-12-21T10:30:00')).toEqual([[P1, 1]]);
    expect(due(order(), '2026-12-21T11:01:00')).toBeNull();
  });

  it('no dispatch time on record → nothing', () => {
    expect(due(order({ shipments: [parcel({ shippedAt: undefined })] }), DUE)).toBeNull();
  });
});

describe('stops', () => {
  it.each([
    ['delivered', { status: 'delivered' }],
    ['lost', { status: 'lost' }],
    ['still packed', { status: 'packed' }],
    ['out for delivery', { trackingSteps: [{ status: 'out_for_delivery' }] }],
    ['missed delivery, back in transit', { trackingSteps: [{ status: 'delivery_failed' }, { status: 'in_transit' }] }],
    ['courier says out for delivery', { courierSync: { lastStatus: 'out_for_delivery' } }],
    ['customer already told it is late', { eta: { day: '2026-12-20' }, delayNotice: { key: 'date-2026-12-20', day: '2026-12-20', kind: 'date' } }],
    ['date moved later, delay message on its way', { eta: { day: '2026-12-20' }, etaHistory: [{ to: '2026-12-10' }, { from: '2026-12-10', to: '2026-12-20' }] }],
    ['team date has passed', { eta: { day: '2026-12-08' } }],
    ['customer date has passed', { estimatedDelivery: ist('2026-12-08T12:00:00') }],
  ])('parcel: %s', (_, over) => {
    expect(due(order({ shipments: [parcel(over)] }), DUE)).toBeNull();
  });

  it.each([
    ['cancelled', { status: 'cancelled' }],
    ['returned', { status: 'returned' }],
    ['delivered', { status: 'delivered' }],
    ['refunded', { paymentStatus: 'refunded' }],
    ['refund under way', { refundDetails: { status: 'processing', refundType: 'full' } }],
    ['return open', { returnRequest: { status: 'approved', requestedAt: SHIPPED } }],
    ['customer turned email off', { emailUpdatesOptIn: false }],
  ])('order: %s', (_, over) => {
    expect(due(order(over), DUE)).toBeNull();
  });

  it('does not stop for picked up / in transit, a date still ahead, or an unpaid ship-before-payment order', () => {
    const o = order({ paymentStatus: 'pending', shipments: [parcel({ trackingSteps: [{ status: 'in_transit' }], eta: { day: '2026-12-09' } })] });
    expect(due(o, DUE)).toEqual([[P1, 1]]);
  });

  it('off switches: its own, and the one for all progress messages', () => {
    expect(due(order(), DUE, loadCustomerProgressConfig({ CUSTOMER_ON_THE_ROAD: 'off' }))).toBeNull();
    expect(due(order(), DUE, loadCustomerProgressConfig({ CUSTOMER_PROGRESS_UPDATES: 'off' }))).toBeNull();
    expect(loadCustomerProgressConfig({ CUSTOMER_ON_THE_ROAD: 'off' }).enabled).toBe(true);
  });
});

describe('several parcels', () => {
  const two = (second, over = {}) => order({ shipments: [parcel(), parcel({ _id: P2, ...second })], ...over });

  it('both due → one message about both', () => {
    expect(due(two({}), DUE)).toEqual([[P1, 1], [P2, 1]]);
  });

  it('one delivered, late or cancelled does not stop the other', () => {
    expect(due(two({ status: 'delivered' }), DUE)).toEqual([[P1, 1]]);
    expect(due(two({ eta: { day: '2026-12-08' } }), DUE)).toEqual([[P1, 1]]);
  });

  it('the second parcel falling due later the same day waits for the next day', () => {
    const o = two({ shippedAt: ist('2026-12-07T15:00:00') }, { roadUpdates: [sentAt(DUE)] });
    expect(due(o, '2026-12-09T15:00:00')).toBeNull();
    expect(due(o, '2026-12-10T10:00:00')).toEqual([[P2, 1]]);
  });

  it('a part-shipped order (still processing) is covered', () => {
    expect(due(order({ status: 'processing', shipments: [parcel(), { _id: P2, status: 'packed' }] }), DUE)).toEqual([[P1, 1]]);
  });
});

describe('order shipped without parcels', () => {
  const legacy = (over = {}) => order({ shipments: [], trackingNumber: 'AWB9', fulfillmentMetrics: { shippedAt: SHIPPED }, ...over });
  it('is covered, and stops once its timeline says out for delivery', () => {
    expect(due(legacy(), DUE)).toEqual([['order', 1]]);
    expect(due(legacy({ trackingEvents: [{ status: 'out_for_delivery' }] }), DUE)).toBeNull();
    expect(due(legacy({ status: 'processing' }), DUE)).toBeNull();
  });
});

it('keys are per parcel and per occurrence', () => {
  expect(roadKey(P1, 2)).toBe(`on_the_road:${P1}:2`);
});

describe('the email', () => {
  let saved;
  beforeAll(() => { saved = process.env.FRONTEND_URL; process.env.FRONTEND_URL = 'https://shop.example'; });
  afterAll(() => { if (saved === undefined) delete process.env.FRONTEND_URL; else process.env.FRONTEND_URL = saved; });
  const mail = (o, shipments = o.shipments, at = DUE) => orderProgressEmail({ order: o, kind: 'on_the_road', shipments, now: ist(at).getTime() });

  it('names the courier, gives the tracking link, and promises only a delivery message', () => {
    const { subject, text, html } = mail(order());
    expect(subject).toBe('Your order AB-BBBBBBBB is on its way');
    expect(text).toContain('Hi Rahul,');
    expect(text).toContain("your order AB-BBBBBBBB is with Kallada Logistics and on its way to you. You can track it below, and we'll message you when it's delivered.");
    expect(text).toContain('Tracking number: AWB123');
    expect(text).toContain('https://courier.example/t?awb=AWB123');
    expect(html).toContain('https://courier.example/t?awb=AWB123');
    expect(text).not.toMatch(/expected delivery/i);
  });

  it('mentions the date only while it has not passed', () => {
    const o = order({ shipments: [parcel({ eta: { day: '2026-12-10' } })] });
    expect(mail(o).text).toContain('The expected delivery date is Thu, 10 Dec 2026.');
    expect(mail(o, o.shipments, '2026-12-11T10:00:00').text).not.toMatch(/expected delivery/i);
  });

  it('no courier and no tracking number: still true, no empty lines', () => {
    const o = order({ shipments: [parcel({ carrier: undefined, trackingNumber: '' })] });
    const { text, html } = mail(o);
    expect(text).toContain('is with our courier partner and on its way to you');
    expect(text + html).not.toMatch(/Tracking number|undefined|null/);
    expect(text).toContain('https://shop.example/');
  });

  it('drops a courier link that is not for this number, or not a web link', () => {
    for (const trackingUrl of ['https://courier.example/t?awb=OLD', 'javascript:AWB123']) {
      const { html } = mail(order({ shipments: [parcel({ carrier: { name: 'K', trackingUrl } })] }));
      expect(html).not.toContain(trackingUrl);
    }
  });

  it('escapes what staff typed', () => {
    expect(mail(order({ shipments: [parcel({ carrier: { name: '<b>x</b>' } })] })).html).not.toContain('<b>x</b>');
  });

  it('part of an order says so; both parcels are listed in one email', () => {
    const o = order({ shipments: [parcel(), parcel({ _id: P2, trackingNumber: 'AWB456', carrier: { name: 'DTDC' } })] });
    expect(mail(o, [o.shipments[0]]).subject).toBe('Part of your order AB-BBBBBBBB is on its way');
    const { subject, text } = mail(o);
    expect(subject).toBe('Your order AB-BBBBBBBB is on its way');
    expect(text).toContain('in 2 parcels');
    expect(text).toContain('Parcel 1 tracking details');
    expect(text).toContain('AWB456');
  });
});
