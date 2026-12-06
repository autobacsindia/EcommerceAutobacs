import {
  EMPTY_PARTNER, heldItems, MAX_PROOFS_PER_UPLOAD, ownStockLines, ownStockProblem, partnerFields, partnerFromParcel, partnerOptions,
  partnerProblem, proofRoom, proofsOf, safeHttpUrl, shipLabel, shippedMessage, supplierParcelLines, supplierShipProblem,
} from '../src/lib/dispatch';
import { createDeskApi, deskPaths, dispatchFields, parcelFixFields } from '../src/api/desk';
import type { WorkOrder } from '../src/api/types';

type Line = WorkOrder['lines'][number];
const line = (p: Partial<Line> & { itemId: string }): Line => ({
  name: `Item ${p.itemId}`, variantLabel: null, quantity: 1, price: 100, stage: 'to_ship', stageLabel: 'To ship', actions: [], unshipped: 1, ...p,
});

const OPTIONS = partnerOptions([
  { code: 'DTDC', name: 'DTDC', deliveryPartner: true },
  { code: 'BLUEDART', name: 'Blue Dart', deliveryPartner: true },
  { code: 'INDIAPOST', name: 'India Post', deliveryPartner: false },
]);

describe('delivery partners (RV web lib/deliveryPartners)', () => {
  test('only dispatch partners are offered, and "Other" is always there, last', () => {
    expect(OPTIONS.map((o) => o.code)).toEqual(['DTDC', 'BLUEDART', 'OTHER']);
    expect(partnerOptions(null).map((o) => o.code)).toEqual(['OTHER']);
    // A server that already lists Other is left as it is (no duplicate).
    expect(partnerOptions([{ code: 'OTHER', name: 'Other', deliveryPartner: true }])).toHaveLength(1);
  });

  test('a link must be plain http(s): no javascript:, no data:, no credentials', () => {
    expect(safeHttpUrl('https://track.example.com/x?id=1')).toBe('https://track.example.com/x?id=1');
    expect(safeHttpUrl(' http://a.in ')).toBe('http://a.in');
    for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'ftp://a.in', 'https://user:pw@a.in/', 'a.in', '', null, `https://a.in/${'x'.repeat(600)}`]) {
      expect(safeHttpUrl(bad)).toBeNull();
    }
  });

  test('what stops a send: nothing chosen (only when required), Other without a name, a bad link', () => {
    expect(partnerProblem(EMPTY_PARTNER)).toBe('');
    expect(partnerProblem(EMPTY_PARTNER, { required: true })).toMatch(/Choose the delivery partner/);
    expect(partnerProblem({ code: 'DTDC', name: 'DTDC', url: '' }, { required: true })).toBe('');
    expect(partnerProblem({ code: 'OTHER', name: ' ', url: '' })).toMatch(/name/);
    expect(partnerProblem({ code: 'OTHER', name: 'Local van', url: 'javascript:x' })).toMatch(/http/);
    expect(partnerProblem({ code: 'OTHER', name: 'Local van', url: '' })).toBe('');
  });

  test('the fields sent: code + the listed name; Other sends the typed name and page', () => {
    expect(partnerFields(EMPTY_PARTNER, OPTIONS)).toEqual([]);
    // The name comes from the server's list, not from what the form happened to hold.
    expect(partnerFields({ code: 'BLUEDART', name: 'stale', url: 'https://ignored.example' }, OPTIONS)).toEqual([['courierCode', 'BLUEDART'], ['courierName', 'Blue Dart']]);
    expect(partnerFields({ code: 'OTHER', name: ' Local van ', url: ' https://van.example/t ' }, OPTIONS))
      .toEqual([['courierCode', 'OTHER'], ['courierName', 'Local van'], ['courierUrl', 'https://van.example/t']]);
  });

  test('a recorded parcel pre-fills the edit form: by code, by an old typed name, else as Other', () => {
    expect(partnerFromParcel({ courier: 'whatever', courierCode: 'DTDC' }, OPTIONS)).toEqual({ code: 'DTDC', name: 'DTDC', url: '' });
    expect(partnerFromParcel({ courier: 'blue dart' }, OPTIONS)).toEqual({ code: 'BLUEDART', name: 'Blue Dart', url: '' });
    expect(partnerFromParcel({ courier: 'Local van', courierCode: 'OTHER', courierUrl: 'https://van.example' }, OPTIONS)).toEqual({ code: 'OTHER', name: 'Local van', url: 'https://van.example' });
    // A derived link on a typed courier is not the "Other" page.
    expect(partnerFromParcel({ courier: 'Local van', courierUrl: 'https://x.example' }, OPTIONS).url).toBe('');
    expect(partnerFromParcel({ courier: '' }, OPTIONS)).toEqual(EMPTY_PARTNER);
  });
});

describe('which lines a dispatch form offers (the server’s actions decide)', () => {
  const lines = [
    line({ itemId: 'a', actions: ['ship'] }),
    line({ itemId: 'b', actions: ['ship'], stage: 'stock_check' }),
    line({ itemId: 'c', actions: ['dispatch_own'], stage: 'own_stock' }),
    line({ itemId: 'd', actions: ['ship'], unshipped: 0 }),
    line({ itemId: 'e', actions: [], partsWaiting: '1 of 2 parts paid' }),
    line({ itemId: 'f', actions: ['in_stock'] }),
  ];

  test('supplier parcel: only "ship" lines with something left; nothing the server did not list', () => {
    const { shippable, waiting } = supplierParcelLines(lines, new Map());
    expect(shippable.map((l) => l.itemId)).toEqual(['a', 'b']);
    expect(waiting).toEqual([]);
  });

  test('an unpaid supplier balance or a waiting split part is shown but cannot be ticked', () => {
    const held = heldItems(lines, [{ itemIds: ['a'], fullyPaid: false }, { itemIds: ['b'], fullyPaid: true }]);
    expect([...held.keys()].sort()).toEqual(['a', 'e']);
    expect(held.get('e')).toContain('1 of 2 parts paid');
    const { offered, shippable, waiting } = supplierParcelLines(lines, held);
    expect(offered.map((l) => l.itemId)).toEqual(['a', 'b', 'e']);
    expect(shippable.map((l) => l.itemId)).toEqual(['b']);
    expect(waiting.map((l) => l.itemId)).toEqual(['a', 'e']);
  });

  test('no deals read (the lookup failed) still leaves the server’s lines; it refuses a held one itself', () => {
    expect(heldItems([line({ itemId: 'a' })], undefined).size).toBe(0);
  });

  test('our warehouse: only "dispatch_own" lines with something left', () => {
    expect(ownStockLines(lines).map((l) => l.itemId)).toEqual(['c']);
    expect(ownStockLines([line({ itemId: 'c', actions: ['dispatch_own'], unshipped: 0 })])).toEqual([]);
  });

  test('an older server without `unshipped` falls back to the quantity', () => {
    expect(ownStockLines([line({ itemId: 'c', actions: ['dispatch_own'], unshipped: undefined, quantity: 2 })])).toHaveLength(1);
  });
});

describe('form checks and words', () => {
  test('supplier form needs a proof photo and an item; the partner is optional', () => {
    expect(supplierShipProblem({ photos: 0, chosen: 1, partner: EMPTY_PARTNER })).toMatch(/photo/);
    expect(supplierShipProblem({ photos: 1, chosen: 0, partner: EMPTY_PARTNER })).toMatch(/at least one item/);
    expect(supplierShipProblem({ photos: 1, chosen: 1, partner: EMPTY_PARTNER })).toBe('');
    expect(supplierShipProblem({ photos: 1, chosen: 1, partner: { code: 'OTHER', name: '', url: '' } })).toMatch(/name/);
  });

  test('warehouse form needs the partner and tracking number; photos are optional', () => {
    expect(ownStockProblem({ chosen: 1, partner: EMPTY_PARTNER, tracking: 'T1' })).toMatch(/delivery partner/);
    expect(ownStockProblem({ chosen: 1, partner: { code: 'DTDC', name: 'DTDC', url: '' }, tracking: '  ' })).toMatch(/tracking/);
    expect(ownStockProblem({ chosen: 0, partner: { code: 'DTDC', name: 'DTDC', url: '' }, tracking: 'T1' })).toMatch(/at least one item/);
    expect(ownStockProblem({ chosen: 1, partner: { code: 'DTDC', name: 'DTDC', url: '' }, tracking: 'T1' })).toBe('');
  });

  test('button words', () => {
    expect(shipLabel('supplier', 1, 1)).toBe('Upload proof & mark shipped');
    expect(shipLabel('supplier', 3, 3)).toBe('Upload proof & ship all items');
    expect(shipLabel('supplier', 2, 3)).toBe('Upload proof & ship 2 of 3 items');
    expect(shipLabel('own', 1, 1)).toBe('Dispatch');
    expect(shipLabel('own', 2, 2)).toBe('Dispatch all items');
    expect(shipLabel('own', 1, 2)).toBe('Dispatch 1 of 2 items');
  });

  test('proofs: every one when sent, the first one from an older server, none otherwise', () => {
    expect(proofsOf({ photos: [{ id: 'p', url: '/u', contentType: 'application/pdf', name: 'a.pdf' }], photoUrl: '/first' })).toHaveLength(1);
    expect(proofsOf({ photoUrl: '/first' })).toEqual([{ id: 'first', url: '/first', contentType: 'image/jpeg', name: '' }]);
    expect(proofsOf({ photoUrl: null })).toEqual([]);
  });

  test('room for more proofs on a parcel: 20 an upload, 50 on the parcel', () => {
    expect(proofRoom(0, 0)).toBe(MAX_PROOFS_PER_UPLOAD);
    expect(proofRoom(45, 0)).toBe(5);
    expect(proofRoom(50, 0)).toBe(0);
    expect(proofRoom(50, 3)).toBe(3);
  });

  test('the WhatsApp text promises a photo only when there is one', () => {
    const o = { orderNumber: 'AB-1', customer: { name: ' Arjun Menon ', email: '', phone: '' } };
    const withPhoto = shippedMessage(o, { courier: 'DTDC', trackingNumber: 'D1', photoUrl: '/p' });
    expect(withPhoto).toContain('Hi Arjun, your Autobacs India order AB-1 has been shipped via DTDC.');
    expect(withPhoto).toContain('Tracking number: D1');
    expect(withPhoto).toContain('shared a photo');
    const none = shippedMessage({ ...o, customer: { ...o.customer, name: '' } }, { courier: '', trackingNumber: '', photoUrl: null });
    expect(none).toBe('Hi there, your Autobacs India order AB-1 has been shipped.\nThank you for shopping with us!');
  });
});

describe('what goes to the server (the panel’s own request shapes)', () => {
  test('paths', () => {
    expect(deskPaths.ship('o 1')).toBe('/staff/work/orders/o%201/ship');
    expect(deskPaths.dispatchOwn('o1')).toBe('/staff/work/orders/o1/dispatch-own');
    expect(deskPaths.parcel('o1', 's1')).toBe('/staff/work/orders/o1/parcels/s1');
    expect(deskPaths.supplierHolds('o1')).toBe('/payment-requests/order/o1');
  });

  test('supplier parcel: itemIds as JSON, the partner, tracking only when known', () => {
    expect(dispatchFields({ itemIds: ['a', 'b'], partner: [['courierCode', 'DTDC'], ['courierName', 'DTDC']], trackingNumber: ' D1 ' }, 'ship'))
      .toEqual([['itemIds', '["a","b"]'], ['courierCode', 'DTDC'], ['courierName', 'DTDC'], ['trackingNumber', 'D1']]);
    expect(dispatchFields({ itemIds: ['a'], partner: [], trackingNumber: '  ' }, 'ship')).toEqual([['itemIds', '["a"]']]);
  });

  test('warehouse parcel always names the tracking number (the server refuses a blank)', () => {
    expect(dispatchFields({ itemIds: ['c'], partner: [['courierCode', 'DTDC']], trackingNumber: '' }, 'own')).toContainEqual(['trackingNumber', '']);
  });

  test('correcting a parcel: no partner clears the courier; removed proofs go as a JSON list', () => {
    expect(parcelFixFields({ partner: [], trackingNumber: ' D2 ', removePhotoIds: [] })).toEqual([['courierName', ''], ['trackingNumber', 'D2']]);
    expect(parcelFixFields({ partner: [['courierCode', 'DTDC'], ['courierName', 'DTDC']], trackingNumber: '', removePhotoIds: ['p1', 'p2'] }))
      .toEqual([['courierCode', 'DTDC'], ['courierName', 'DTDC'], ['trackingNumber', ''], ['removePhotoIds', '["p1","p2"]']]);
  });

  test('ship / dispatch-own POST, a correction PUTs; photos ride in the `photo` field; the answer is the server’s order', async () => {
    const order = { id: 'o1', orderNumber: 'AB-1' };
    const upload = jest.fn().mockResolvedValue({ order });
    const api = createDeskApi({ http: { upload } as never, baseUrl: 'https://api.example/api/v1', downloadPdf: jest.fn(), isWeb: false });
    const photos = [{ uri: 'file:///a.jpg', mimeType: 'image/jpeg' as const }, { uri: 'file:///b.jpg', mimeType: 'image/jpeg' as const }];

    await expect(api.ship('o1', { itemIds: ['a'], partner: [], trackingNumber: '', photos })).resolves.toBe(order);
    await api.dispatchOwn('o1', { itemIds: ['c'], partner: [['courierCode', 'DTDC'], ['courierName', 'DTDC']], trackingNumber: 'D1', photos: [] });
    await api.editParcel('o1', 's1', { partner: [], trackingNumber: 'D2', photos: [], removePhotoIds: ['p1'] });

    expect(upload.mock.calls[0][0]).toBe('/staff/work/orders/o1/ship');
    expect(upload.mock.calls[0][2]).toBeUndefined(); // POST
    const shipForm = upload.mock.calls[0][1] as FormData;
    expect(shipForm.getAll('photo')).toHaveLength(2);
    expect(shipForm.get('itemIds')).toBe('["a"]');
    expect(shipForm.get('trackingNumber')).toBeNull();

    expect(upload.mock.calls[1][0]).toBe('/staff/work/orders/o1/dispatch-own');
    expect((upload.mock.calls[1][1] as FormData).get('trackingNumber')).toBe('D1');
    expect((upload.mock.calls[1][1] as FormData).getAll('photo')).toHaveLength(0);

    expect(upload.mock.calls[2][0]).toBe('/staff/work/orders/o1/parcels/s1');
    expect(upload.mock.calls[2][2]).toBe('PUT');
    expect((upload.mock.calls[2][1] as FormData).get('removePhotoIds')).toBe('["p1"]');
  });

  test('supplier holds: only what the form needs is kept; a missing list is empty', async () => {
    const get = jest.fn()
      .mockResolvedValueOnce({ deals: [{ itemIds: ['a'], fullyPaid: false, balanceDue: 5000, currency: 'INR' }] })
      .mockResolvedValueOnce({});
    const api = createDeskApi({ http: { get } as never, baseUrl: 'https://api.example/api/v1', downloadPdf: jest.fn() });
    await expect(api.supplierHolds('o1')).resolves.toEqual([{ itemIds: ['a'], fullyPaid: false }]);
    await expect(api.supplierHolds('o1')).resolves.toEqual([]);
  });

  test('a proof file downloads from the API host with the Bearer header', async () => {
    const downloadPdf = jest.fn().mockResolvedValue('file:///cache/x.pdf');
    const authHeader = jest.fn().mockResolvedValue({ Authorization: 'Bearer t' });
    const api = createDeskApi({ http: { authHeader } as never, baseUrl: 'https://api.example/api/v1', downloadPdf });
    await api.downloadFile('/api/v1/staff/work/orders/o1/parcels/s1/photos/p1', 'AB 1/proof.pdf');
    expect(downloadPdf).toHaveBeenCalledWith('https://api.example/api/v1/staff/work/orders/o1/parcels/s1/photos/p1', { Authorization: 'Bearer t' }, 'AB-1-proof.pdf');
  });
});
