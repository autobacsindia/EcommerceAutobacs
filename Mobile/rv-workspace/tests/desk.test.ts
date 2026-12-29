import { createDeskApi, deskPaths, type Departure, type GstInvoiceState, type RateCard } from '../src/api/desk';
import { createMockDeskApi } from '../src/api/deskMock';
import type { Http } from '../src/api/http';
import { addBand, changedSince, MAX_BANDS, RATE_FIELDS, removeBand, toBands, toForm, toPayload } from '../src/lib/deliveryFees';
import { sendPlan, sendStatus } from '../src/lib/gstInvoice';
import { dayLabel, departureProblem, itemsToMove, noteEditableOnPhone, timing } from '../src/lib/handover';
import { isRichText, richTextToPlain } from '../src/lib/richText';

const BASE = 'https://api.example/api/v1';

describe('paths (the panel’s own endpoints)', () => {
  test('GST invoices, handover, extra received', () => {
    expect(deskPaths.gstPending('missing')).toBe('/gst-invoices/pending?show=missing');
    expect(deskPaths.gstPending('unsent', 'c 1')).toBe('/gst-invoices/pending?show=unsent&cursor=c+1');
    expect(deskPaths.gstInvoice('o1')).toBe('/gst-invoices/orders/o1');
    expect(deskPaths.departures()).toBe('/staff/departures');
    expect(deskPaths.departures('n')).toBe('/staff/departures?cursor=n');
    expect(deskPaths.departure('d/1')).toBe('/staff/departures/d%2F1');
    expect(deskPaths.extraReceived({})).toBe('/staff/extra-received');
    expect(deskPaths.extraReceived({ from: '2026-12-01', to: '2026-12-05', cursor: 'x' })).toBe('/staff/extra-received?from=2026-12-01&to=2026-12-05&cursor=x');
    expect(deskPaths.receivedProof('x1', 'f1')).toBe('/api/v1/staff/extra-charges/x1/proof/f1');
  });
});

// ── GST invoice ──────────────────────────────────────────────────────────────

const inv = (p: Partial<GstInvoiceState> = {}): GstInvoiceState => ({
  orderId: 'o1', orderRef: 'AB-1', status: 'shipped', dispatched: true, customerEmail: 'c@example.test', uploaded: true, number: 'INV-1',
  date: '2026-12-03', fileName: 'i.pdf', version: 1, uploadedByName: 'A', uploadedAt: null, sendCount: 0, sentCount: 0, sending: false,
  lastSendFailed: false, sendError: null, lastSentAt: null, lastSentTo: '', sentFileIsOld: false, history: [], ...p,
});
const when = (iso: string) => `<${iso}>`;

describe('GST invoice card', () => {
  test('nothing to send without an upload or a customer email', () => {
    expect(sendPlan(inv({ uploaded: false }), when)).toBeNull();
    expect(sendPlan(inv({ customerEmail: '' }), when)).toBeNull();
  });

  test('first send: one question, not a re-send', () => {
    expect(sendPlan(inv(), when)).toEqual({ label: 'Send to customer', question: 'Email GST invoice INV-1 to c@example.test?', confirmResend: false });
    expect(sendPlan(inv({ lastSendFailed: true }), when)?.label).toBe('Try sending again');
  });

  test('already sent: asks again, says when, and that the file changed — and only then confirms a re-send', () => {
    const p = sendPlan(inv({ sentCount: 1, lastSentAt: 'T', sentFileIsOld: true }), when)!;
    expect(p.label).toBe('Send again');
    expect(p.confirmResend).toBe(true);
    expect(p.question).toContain('already emailed this invoice on <T>');
    expect(p.question).toContain('replaced since');
  });

  test('status line', () => {
    expect(sendStatus(inv())).toEqual({ text: 'Not sent to the customer yet.', tone: 'warn' });
    expect(sendStatus(inv({ sending: true, sendError: 'mailbox busy' })).text).toBe('Sending to c@example.test… Retrying: mailbox busy');
    expect(sendStatus(inv({ lastSendFailed: true, sentCount: 1, lastSentTo: 'old@example.test' }))).toEqual({
      text: 'Not sent to the customer. The email did not go through. (An earlier email did reach old@example.test.)', tone: 'bad',
    });
    expect(sendStatus(inv({ sentCount: 2, lastSentTo: 'c@example.test' }))).toEqual({ text: 'Emailed to c@example.test · sent 2 times', tone: 'ok' });
    expect(sendStatus(inv({ sentCount: 1, lastSentTo: 'c@example.test', sentFileIsOld: true })).tone).toBe('warn');
  });

  test('a send carries the send count on screen (a double tap is one email) and the PDF downloads with auth', async () => {
    const post = jest.fn().mockResolvedValue({ invoice: inv({ sendCount: 1 }), duplicate: true });
    const downloadPdf = jest.fn().mockResolvedValue('file:///x.pdf');
    const authHeader = jest.fn().mockResolvedValue({ Authorization: 'Bearer t' });
    const api = createDeskApi({ http: { post, authHeader } as never, baseUrl: BASE, downloadPdf });
    const res = await api.gstSend('o1', { expectedSends: 0, confirmResend: false });
    expect(post).toHaveBeenCalledWith('/gst-invoices/orders/o1/send', { expectedSends: 0, confirmResend: false });
    expect(res.duplicate).toBe(true);
    await api.gstPdf('o1', 'INV/26-27/0412');
    expect(downloadPdf).toHaveBeenCalledWith(`${BASE}/gst-invoices/orders/o1/file`, { Authorization: 'Bearer t' }, 'INV-26-27-0412.pdf');
  });
});

// ── handover ─────────────────────────────────────────────────────────────────

const dep = (p: Partial<Departure> = {}): Departure => ({
  id: 'd1', user: { id: 'u', name: 'Kiran' }, team: 'procurement', teamLabel: 'Procurement', lastDay: '2026-12-10', daysLeft: 4, status: 'open',
  successor: null, rev: 3, createdAt: '2026-11-10T00:00:00Z', can: { manage: false, writeNote: true }, ...p,
});

describe('handover', () => {
  test('timing chip (RV web timing)', () => {
    expect(timing({ status: 'left', daysLeft: -9 })).toEqual({ label: 'Access removed', tone: 'grey' });
    expect(timing({ status: 'cancelled', daysLeft: 5 }).label).toBe('Cancelled');
    expect(timing({ status: 'open', daysLeft: -1 })).toEqual({ label: 'Last day has passed', tone: 'bad' });
    expect(timing({ status: 'open', daysLeft: 0 }).label).toBe('Last day is today');
    expect(timing({ status: 'open', daysLeft: 1 })).toEqual({ label: '1 day left', tone: 'warn' });
    expect(timing({ status: 'open', daysLeft: 3 }).label).toBe('3 days left');
    expect(timing({ status: 'open', daysLeft: 4 })).toEqual({ label: '4 days left', tone: 'info' });
  });

  test('the note is edited on the phone only when the server allows AND it has no formatting to lose', () => {
    expect(noteEditableOnPhone(dep({ note: 'plain text', responsibilities: '' }))).toBe(true);
    expect(noteEditableOnPhone(dep())).toBe(true);
    expect(noteEditableOnPhone(dep({ can: { manage: true, writeNote: false } }))).toBe(false);
    expect(noteEditableOnPhone(dep({ note: '<p>Formatted on RV web</p>' }))).toBe(false);
    expect(noteEditableOnPhone(dep({ note: 'plain', responsibilities: '<ul><li>a</li></ul>' }))).toBe(false);
  });

  test('orders are never moved; tasks, leads, quotations and lessons are', () => {
    const row = { id: '1', label: 'x' };
    expect(itemsToMove({ work: { tasks: [row, row], leads: [row], quotations: [], lessons: [row], orders: [row, row, row] } })).toBe(4);
  });

  test('a calendar day is shown without shifting across time zones', () => {
    expect(dayLabel('2026-12-01')).toBe('1 Dec 2026');
    expect(dayLabel('2026-01-31T18:30:00Z')).toBe('31 Jan 2026');
    expect(dayLabel('')).toBe('');
    expect(dayLabel(undefined)).toBe('');
  });

  test('a note save sends the rev on screen; cancel and start handover post to the record', async () => {
    const patch = jest.fn().mockResolvedValue({ departure: dep({ rev: 4 }) });
    const post = jest.fn().mockResolvedValue({ departure: dep({ status: 'cancelled' }), work: {}, result: { moved: 2, failed: 0 } });
    const api = createDeskApi({ http: { patch, post } as never, baseUrl: BASE, downloadPdf: jest.fn() });
    const next = await api.saveHandoverNote({ id: 'd1', rev: 3 }, { note: 'n', responsibilities: 'r' });
    expect(patch).toHaveBeenCalledWith('/staff/departures/d1', { rev: 3, note: 'n', responsibilities: 'r' });
    expect(next.rev).toBe(4);
    await api.cancelDeparture('d1');
    await api.startHandover('d1');
    expect(post).toHaveBeenNthCalledWith(1, '/staff/departures/d1/cancel', {});
    expect(post).toHaveBeenNthCalledWith(2, '/staff/departures/d1/handover', {});
  });
});

describe('formatted text is shown as plain text, never rendered', () => {
  test('what counts as formatted', () => {
    expect(isRichText('<p>hi</p>')).toBe(true);
    expect(isRichText('  <ul><li>a</li></ul>')).toBe(true);
    expect(isRichText('a < b and <b>bold</b>')).toBe(false);
    expect(isRichText(null)).toBe(false);
  });
  test('paragraphs, lists, numbered lists, checklists and entities', () => {
    expect(richTextToPlain(' plain text ')).toBe('plain text');
    expect(richTextToPlain('<p>One &amp; two</p><p>Three</p>')).toBe('One & two\nThree');
    expect(richTextToPlain('<ul><li><p>a</p></li><li><p>b</p></li></ul>')).toBe('• a\n\n• b');
    expect(richTextToPlain('<ol start="3"><li>c</li><li>d</li></ol>')).toBe('3. c\n4. d');
    expect(richTextToPlain('<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><label><input type="checkbox"></label><div><p>done</p></div></li></ul>')).toBe('[x] done');
    expect(richTextToPlain('<p>x<script>alert(1)</script></p>')).toBe('xalert(1)');
    expect(richTextToPlain(null)).toBe('');
  });
});

// ── delivery fees ────────────────────────────────────────────────────────────

const card: RateCard = {
  chargeAtCheckout: true, volumetricDivisor: 4500,
  courier: { maxKg: 10, slabKg: 0.5, slabRate: 60 },
  freight: { minimum: 450, docket: 100, otherCharges: 0, fuel: 50, hamaliPerKg: 1 },
  packing: { small: 40, medium: 80, large: 350, xl: 1800 },
  remoteAreaFee: 150, paymentFeePercent: 2, paymentFeeGstPercent: 18, paymentFeeMax: 0,
  xlBox: { weightKg: 60, lengthCm: 208, breadthCm: 70, heightCm: 85 },
  gstOnFees: { enabled: false, percent: 18 },
  origin: { label: 'Delhi', pin: '110001', lat: 28.6139, lng: 77.209 },
  distanceBands: [{ upToKm: 500, ratePerKg: 12, slabRate: 50 }, { upToKm: null, ratePerKg: 16, slabRate: null }],
  updatedAt: '2026-12-01T10:00:00.000Z', remotePinCount: 3, pinLocationCount: 9,
};

describe('delivery fees form (rates only; the server validates and saves)', () => {
  test('every field of the rate card is in the form, as text', () => {
    const f = toForm(card);
    expect(Object.keys(f)).toHaveLength(RATE_FIELDS.reduce((n, g) => n + g.rows.length, 0));
    expect(f['courier.slabRate']).toBe('60');
    expect(f['origin.label']).toBe('Delhi');
    expect(f['paymentFeeMax']).toBe('0');
  });

  test('the payload NEVER names the admin-only switches (the server would refuse the whole save)', () => {
    const body = toPayload(toForm(card), toBands(card));
    expect(body).not.toHaveProperty('chargeAtCheckout');
    expect(body.gstOnFees).toEqual({ percent: '18' });
    expect((body.gstOnFees as Record<string, unknown>).enabled).toBeUndefined();
  });

  test('values go as typed (trimmed) — a blank stays blank for the server to refuse, never becomes 0', () => {
    const f = { ...toForm(card), 'courier.slabRate': ' 65.5 ', 'freight.fuel': '' };
    const body = toPayload(f, toBands(card)) as { courier: Record<string, string>; freight: Record<string, string>; origin: Record<string, string> };
    expect(body.courier).toEqual({ maxKg: '10', slabKg: '0.5', slabRate: '65.5' });
    expect(body.freight.fuel).toBe('');
    expect(body.origin).toEqual({ label: 'Delhi', pin: '110001', lat: '28.6139', lng: '77.209' });
  });

  test('bands: the last one is open-ended; a blank small-parcel rate means "all-India rate"', () => {
    expect(toBands(card)).toEqual([{ upToKm: '500', ratePerKg: '12', slabRate: '50' }, { upToKm: '', ratePerKg: '16', slabRate: '' }]);
    expect(toPayload({}, [{ upToKm: ' 500 ', ratePerKg: '12', slabRate: '' }, { upToKm: '999', ratePerKg: ' 16 ', slabRate: '70' }]).distanceBands)
      .toEqual([{ upToKm: '500', ratePerKg: '12', slabRate: null }, { upToKm: null, ratePerKg: '16', slabRate: '70' }]);
  });

  test('adding goes before the open-ended band; the last band and the only band can’t be removed; ten at most', () => {
    const two = toBands(card);
    const three = addBand(two);
    expect(three).toHaveLength(3);
    expect(three[2]).toEqual(two[1]);
    expect(three[1]).toEqual({ upToKm: '', ratePerKg: '16', slabRate: '' });
    expect(removeBand(three, 2)).toBe(three);
    expect(removeBand(three, 0)).toEqual([three[1], three[2]]);
    expect(removeBand([two[1]], 0)).toEqual([two[1]]);
    let many = two;
    for (let i = 0; i < 20; i++) many = addBand(many);
    expect(many).toHaveLength(MAX_BANDS);
  });

  test('a card saved by someone else since it was opened stops the save', () => {
    expect(changedSince('2026-12-01T10:00:00.000Z', '2026-12-01T10:00:00.000Z')).toBe(false);
    expect(changedSince('2026-12-01T10:00:00.000Z', '2026-12-02T09:00:00.000Z')).toBe(true);
    expect(changedSince(null, null)).toBe(false);
    expect(changedSince(null, '2026-12-02T09:00:00.000Z')).toBe(true);
  });

  test('reads and saves through the staff endpoint', async () => {
    const get = jest.fn().mockResolvedValue({ config: card });
    const put = jest.fn().mockResolvedValue({ config: { ...card, updatedAt: 'later' } });
    const api = createDeskApi({ http: { get, put } as never, baseUrl: BASE, downloadPdf: jest.fn() });
    await expect(api.deliveryFees()).resolves.toBe(card);
    const body = toPayload(toForm(card), toBands(card));
    await expect(api.saveDeliveryFees(body)).resolves.toMatchObject({ updatedAt: 'later' });
    expect(get).toHaveBeenCalledWith('/staff/delivery-fees');
    expect(put).toHaveBeenCalledWith('/staff/delivery-fees', body);
  });
});

describe('extra payments received (read only)', () => {
  test('the list is the server’s page: totals and rows untouched', async () => {
    const page = { entries: [], nextCursor: null, totals: { entries: 0, orders: 0, originalTotal: 0, extraReceived: 0, extraGst: 0, newTotal: 0 } };
    const get = jest.fn().mockResolvedValue(page);
    const api = createDeskApi({ http: { get } as never, baseUrl: BASE, downloadPdf: jest.fn() });
    await expect(api.extraReceived({ from: '2026-12-01' })).resolves.toBe(page);
    expect(get).toHaveBeenCalledWith('/staff/extra-received?from=2026-12-01');
  });
});

describe('recording a resignation', () => {
  const input = { resignedOn: '2026-12-01', lastDay: '2026-12-31', reason: 'Moving city', successorId: '' };

  test('sends RV web’s bodies; a change carries the rev and leaves out an unknown resignation date', async () => {
    const post = jest.fn().mockResolvedValue({ departure: dep() });
    const patch = jest.fn().mockResolvedValue({ departure: dep({ rev: 4 }) });
    const api = createDeskApi({ http: { post, patch } as unknown as Http, baseUrl: '', downloadPdf: jest.fn() });
    await api.recordDeparture('u1', input);
    expect(post).toHaveBeenCalledWith('/staff/departures', { userId: 'u1', ...input });
    await api.updateDeparture({ id: 'd1', rev: 3 }, { ...input, resignedOn: '' });
    expect(patch).toHaveBeenCalledWith('/staff/departures/d1', { rev: 3, lastDay: '2026-12-31', reason: 'Moving city', successorId: '' });
  });

  test('the dates are checked before sending', () => {
    expect(departureProblem(input)).toBe('');
    expect(departureProblem({ ...input, lastDay: '2026-11-30' })).toBe('The last day cannot be before the resignation date.');
    expect(departureProblem({ ...input, resignedOn: '' })).toBe('Choose when they resigned.');
    expect(departureProblem({ ...input, resignedOn: '' }, false)).toBe('');
    expect(departureProblem({ resignedOn: '2026-12-01', lastDay: '' })).toBe('Choose their last day.');
  });

  test('demo: a retry is one record, other dates are refused, a stale change is refused', async () => {
    const api = createMockDeskApi();
    const made = await api.recordDeparture('u7', input);
    expect((await api.recordDeparture('u7', input)).id).toBe(made.id);
    await expect(api.recordDeparture('u7', { ...input, lastDay: '2027-01-05' })).rejects.toMatchObject({ status: 409 });
    const next = await api.updateDeparture(made, { ...input, successorId: 'u-me' });
    expect(next.successor?.name).toBe('Demo Staff');
    await expect(api.updateDeparture(made, input)).rejects.toMatchObject({ status: 409 });
  });
});
