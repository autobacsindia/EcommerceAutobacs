import type { Http } from '../src/api/http';
import { listRow, queuePaths } from '../src/api/queues';
import { createSupplyApi, returnFormFields, returnPaths, type EnquiryFull, type ReturnCase, type ReturnClaim, type ReturnLine, type SupplierFull } from '../src/api/supply';
import { createMockSupplyApi } from '../src/api/supplyMock';
import {
  itemPhotoFiles, anyCustomerFault, bankCodeProblem, bankEdited, canOpenClaim, claimForms, DEST_OTHER, DEST_WAREHOUSE, EMPTY_SUPPLIER, enquiryMessage, initialFaults,
  inspectionBody, inspectionProblem, receivedBody, receivedProblem, reviewBody, reviewProblem, settlementBody, settlementProblem,
  supplierBody, supplierProblem, supplierToInput, waNumber, whatsappLink,
} from '../src/lib/supply';

const line = (over: Partial<ReturnLine> = {}): ReturnLine => ({
  orderItemId: 'l1', name: 'Seat cover', quantity: 1, unitPrice: 100, reasonLabel: 'Wrong fit', fault: { claimed: 'ours', confirmed: null, note: null }, ...over,
});
const NO_CAN: ReturnCase['can'] = { review: false, pickup: false, droppedAtStore: false, received: false, supplierCheck: false, inspect: false, refund: false, supplierClaims: false, supplierMoney: false };
const claim = (over: Partial<ReturnClaim> = {}): ReturnClaim => ({ _id: 'c1', status: 'open', supplierName: 'Om', ...over });

describe('return steps send what RV web sends', () => {
  test('paths: a step, a claim step, a private file', () => {
    expect(returnPaths.one('r 1')).toBe('/staff/returns/r%201');
    expect(returnPaths.action('r1', 'review')).toBe('/staff/returns/r1/review');
    expect(returnPaths.action('r1', '/claims/c 1/ship-back')).toBe('/staff/returns/r1/claims/c%201/ship-back');
    expect(returnPaths.file('r1', 'f1')).toBe('/api/v1/staff/returns/r1/files/f1');
  });

  test('multipart fields: undefined/null dropped, objects as JSON, booleans as text', () => {
    expect(returnFormFields({ passed: false, notes: 'ok', disposition: undefined, failAction: null, faults: { l1: { confirmed: 'customer', note: 'x' } } }))
      .toEqual([['passed', 'false'], ['notes', 'ok'], ['faults', '{"l1":{"confirmed":"customer","note":"x"}}']]);
  });

  test('a step with photos is one multipart upload; without, a JSON post — and the answer is the server return', async () => {
    const post = jest.fn().mockResolvedValue({ return: { id: 'r1', ref: 'RT-1' } });
    const upload = jest.fn().mockResolvedValue({ return: { id: 'r1', ref: 'RT-2' } });
    const api = createSupplyApi({ http: { post, upload } as unknown as Http, isWeb: false });
    expect(await api.returnAction('r1', 'pickup', { provider: 'DTDC', trackingNumber: 'A1', bookedBy: 'us' })).toMatchObject({ ref: 'RT-1' });
    expect(post).toHaveBeenCalledWith('/staff/returns/r1/pickup', { provider: 'DTDC', trackingNumber: 'A1', bookedBy: 'us' });
    expect(await api.returnAction('r1', 'inspection', { passed: true, notes: 'fine' }, [{ uri: 'file:///a.jpg', mimeType: 'image/jpeg' }])).toMatchObject({ ref: 'RT-2' });
    expect(upload).toHaveBeenCalledTimes(1);
    expect(upload.mock.calls[0][0]).toBe('/staff/returns/r1/inspection');
    expect(post).toHaveBeenCalledTimes(1);
  });

  test('Check 1: starts from the customer’s claim; a changed fault needs its reason; destination', () => {
    const lines = [line(), line({ orderItemId: null, name: 'Mat', fault: { claimed: 'customer', confirmed: null, note: null } })];
    const faults = initialFaults(lines);
    expect(faults).toEqual({ l1: { confirmed: 'ours', note: '' }, 1: { confirmed: 'customer', note: '' } });
    const input = { faults, dest: DEST_WAREHOUSE, otherSupplier: '', notes: ' ' };
    expect(reviewProblem(lines, input)).toBe('');
    expect(reviewBody(input)).toEqual({ decision: 'approve', faults, notes: undefined, destination: { kind: 'warehouse' } });
    const changed = { ...input, faults: { ...faults, l1: { confirmed: 'customer' as const, note: '' } } };
    expect(reviewProblem(lines, changed)).toMatch(/Seat cover/);
    expect(reviewProblem(lines, { ...input, dest: DEST_OTHER })).toMatch(/supplier/i);
    expect(reviewBody({ ...input, dest: 'Om Auto' }).destination).toEqual({ kind: 'supplier', supplierName: 'Om Auto' });
    expect(reviewBody({ ...input, dest: DEST_OTHER, otherSupplier: ' Raj ' }).destination).toEqual({ kind: 'supplier', supplierName: 'Raj' });
  });

  test('Check 2: needs a result, a note, what happens next, and a photo unless the item is at the supplier', () => {
    const r = { pickupMode: 'courier', lines: [line({ fault: { claimed: 'customer', confirmed: 'customer', note: null } })] };
    const base = { passed: null as boolean | null, notes: '', disposition: '', failAction: '', faults: {}, pickupCost: '', pickupReason: '', photos: 0 };
    expect(inspectionProblem(r, base)).toMatch(/passed or failed/);
    expect(inspectionProblem(r, { ...base, passed: true })).toMatch(/found/);
    expect(inspectionProblem(r, { ...base, passed: true, notes: 'ok' })).toMatch(/happens to the item/);
    expect(inspectionProblem(r, { ...base, passed: false, notes: 'ok' })).toMatch(/failed item/);
    expect(inspectionProblem(r, { ...base, passed: true, notes: 'ok', disposition: 'resell' })).toMatch(/photo/);
    expect(inspectionProblem({ ...r, pickupMode: 'supplier_direct' }, { ...base, passed: true, notes: 'ok', disposition: 'resell' })).toBe('');
    const ready = { ...base, passed: true, notes: ' ok ', disposition: 'resell', photos: 1 };
    expect(inspectionProblem(r, ready)).toBe('');
    expect(inspectionProblem(r, { ...ready, pickupCost: '250' })).toMatch(/what the pickup cost was for/);
    expect(inspectionProblem(r, { ...ready, pickupCost: 'abc' })).toMatch(/rupees/);
    expect(inspectionProblem(r, { ...ready, faults: { l1: { confirmed: 'ours', note: '' } } })).toMatch(/why the fault changed/);
  });

  test('Check 2 body: the pickup cost is the amount typed, sent only for a passed customer-reason return; unchanged faults are not sent', () => {
    const r = { lines: [line({ fault: { claimed: 'customer', confirmed: 'customer', note: null } })] };
    const input = { passed: true, notes: ' ok ', disposition: 'resell', failAction: 'hold', faults: { l1: { confirmed: 'customer' as const, note: '' } }, pickupCost: '250.50', pickupReason: ' DTDC A1 ', photos: 1 };
    expect(inspectionBody(r, input)).toEqual({ passed: true, notes: 'ok', disposition: 'resell', failAction: undefined, faults: undefined, pickupCostRupees: 250.5, pickupCostReason: 'DTDC A1' });
    // Changed to "our fault": no pickup cost goes, and the change is sent with its reason.
    const ours = { ...input, faults: { l1: { confirmed: 'ours' as const, note: 'box was crushed' } } };
    expect(anyCustomerFault(r.lines, ours.faults)).toBe(false);
    expect(inspectionBody(r, ours)).toMatchObject({ faults: ours.faults, pickupCostRupees: undefined, pickupCostReason: undefined });
    expect(inspectionBody(r, { ...input, passed: false })).toMatchObject({ passed: false, disposition: undefined, failAction: 'hold', pickupCostRupees: undefined });
  });

  test('supplier claim forms follow the server flags and the claim status', () => {
    const proc = { can: { ...NO_CAN, supplierClaims: true }, destination: 'warehouse' as const };
    const acc = { can: { ...NO_CAN, supplierMoney: true }, destination: 'warehouse' as const };
    expect(claimForms(proc, claim())).toMatchObject({ answer: true, shipBack: true, settlement: false, received: false });
    expect(claimForms(proc, claim({ status: 'accepted' }))).toMatchObject({ answer: false, shipBack: true, settlement: true });
    expect(claimForms(proc, claim({ status: 'accepted', shipBack: { trackingNumber: 'A1' } })).shipBack).toBe(false);
    expect(claimForms({ ...proc, destination: 'supplier' }, claim()).shipBack).toBe(false);
    // Money received: accounts only. A free replacement arriving: procurement.
    const promised = claim({ status: 'promised', settlement: { kind: 'refund', amountPaise: 5000 } });
    expect(claimForms(proc, promised).received).toBe(false);
    expect(claimForms(acc, promised)).toMatchObject({ received: true, replacement: false, answer: false, settlement: false });
    expect(claimForms(proc, claim({ status: 'promised', settlement: { kind: 'free_replacement', amountPaise: null } }))).toMatchObject({ received: true, replacement: true });
    expect(claimForms({ can: NO_CAN, destination: 'warehouse' }, claim())).toEqual({ answer: false, shipBack: false, settlement: false, received: false, replacement: false });
    expect(claimForms(acc, claim({ status: 'settled' })).received).toBe(false);
  });

  test('a claim is opened only by procurement, after a passed inspection, when there is none', () => {
    const r = { can: { ...NO_CAN, supplierClaims: true }, inspection: { passed: true }, supplierClaims: [] as ReturnClaim[] };
    expect(canOpenClaim(r)).toBe(true);
    expect(canOpenClaim({ ...r, inspection: { passed: false } })).toBe(false);
    expect(canOpenClaim({ ...r, inspection: null })).toBe(false);
    expect(canOpenClaim({ ...r, supplierClaims: [claim()] })).toBe(false);
    expect(canOpenClaim({ ...r, can: NO_CAN })).toBe(false);
  });

  test('settlement and money-received bodies', () => {
    expect(settlementProblem('refund', '')).not.toBe('');
    expect(settlementProblem('refund', '0')).not.toBe('');
    expect(settlementProblem('credit_note', '1200.50')).toBe('');
    expect(settlementProblem('free_replacement', '')).toBe('');
    expect(settlementBody('refund', '1200.50', ' CN-1 ')).toEqual({ kind: 'refund', amountRupees: 1200.5, reference: 'CN-1' });
    expect(settlementBody('free_replacement', '99', '')).toEqual({ kind: 'free_replacement', amountRupees: undefined, reference: undefined });
    const i = { method: 'bank' as const, utr: '', prRef: '', note: '' };
    expect(receivedProblem(false, i)).toMatch(/UTR/);
    expect(receivedProblem(false, { ...i, method: 'deducted' })).toMatch(/PR-0000/);
    expect(receivedProblem(true, i)).toMatch(/replacement/);
    expect(receivedBody(false, { ...i, utr: ' U1 ', prRef: 'PR-9' })).toEqual({ method: 'bank', utr: 'U1', deductedFromRef: undefined });
    expect(receivedBody(false, { ...i, method: 'deducted', utr: 'U1', prRef: 'PR-9' })).toEqual({ method: 'deducted', utr: undefined, deductedFromRef: 'PR-9' });
    expect(receivedBody(true, { ...i, note: ' by courier ' })).toEqual({ note: 'by courier' });
  });

  test('demo: a step taken twice is refused the second time (as the server does) and the first answer is the new return', async () => {
    const api = createMockSupplyApi();
    const r = await api.returnAction('rc2', 'pickup', { provider: 'DTDC', trackingNumber: 'A1', bookedBy: 'us' });
    expect(r).toMatchObject({ status: 'courier_booked', courier: { provider: 'DTDC', trackingNumber: 'A1' } });
    await api.returnAction('rc2', 'received', {});
    await expect(api.returnAction('rc2', 'received', {})).rejects.toMatchObject({ status: 409 });
    await expect(api.returnAction('rc2', 'pickup', { provider: 'X', trackingNumber: 'Y' })).rejects.toMatchObject({ status: 409 });
  });
});

describe('suppliers', () => {
  const saved: SupplierFull = {
    id: 's1', name: 'Om', contactPerson: '', phone: '', email: '', gstin: '', address: '', notes: '', active: true, bankChangedAt: null, bankChangedBy: '', updatedAt: '',
    payment: { method: 'bank', upiId: '', accountName: 'Om', accountNumber: '1234567890', accountMasked: 'XXXXXXXX7890', ifsc: 'HDFC0001234', swift: '', bankName: 'HDFC' },
    can: { edit: true },
  };

  test('the directory list never keeps the full account number', () => {
    const fromServer = { ...saved, payment: { ...saved.payment } };
    const row = listRow(fromServer as never);
    expect(JSON.stringify(row)).not.toContain('1234567890');
    expect(row).toMatchObject({ id: 's1', payment: { method: 'bank', accountMasked: 'XXXXXXXX7890', bankName: 'HDFC' }, can: { edit: true, revealAccount: false } });
    expect(listRow({ id: 's2', name: 'B', active: true, payment: null }).can).toEqual({ edit: false, revealAccount: false });
  });

  test('list path: status tab, search, "after" paging', () => {
    expect(queuePaths.suppliers({})).toBe('/suppliers?status=active');
    expect(queuePaths.suppliers({ status: 'all', q: ' om ', after: 'a1' })).toBe('/suppliers?status=all&q=om&after=a1');
  });

  test('form checks: name, bank fields, IFSC or SWIFT', () => {
    expect(supplierProblem(EMPTY_SUPPLIER, 'ifsc')).toMatch(/name/);
    const v = supplierToInput(saved);
    expect(supplierProblem(v, 'ifsc')).toBe('');
    expect(supplierProblem({ ...v, payment: { ...v.payment, ifsc: 'HDFC1234' } }, 'ifsc')).toMatch(/11 characters/);
    expect(supplierProblem({ ...v, payment: { ...v.payment, accountNumber: '  ' } }, 'ifsc')).toMatch(/account number/);
    expect(supplierProblem({ ...v, payment: { ...v.payment, swift: '' } }, 'swift')).toMatch(/SWIFT/);
    expect(supplierProblem({ ...v, payment: { ...v.payment, method: 'none', accountNumber: '' } }, 'ifsc')).toBe('');
    expect(bankCodeProblem('swift', 'kasithbk')).toBe('');
    expect(bankCodeProblem('swift', 'KASI')).not.toBe('');
  });

  test('body: GSTIN upper-cased, spaces out of the account number, exactly one bank code, none for UPI', () => {
    const v = { ...supplierToInput(saved), gstin: ' 27abcde1234f1z5 ', payment: { ...supplierToInput(saved).payment, accountNumber: '1234 5678 90', ifsc: ' hdfc0001234 ', swift: 'KASITHBK' } };
    expect(supplierBody(v, 'ifsc')).toMatchObject({ gstin: '27ABCDE1234F1Z5', payment: { accountNumber: '1234567890', ifsc: 'HDFC0001234', swift: '' } });
    expect(supplierBody(v, 'swift').payment).toMatchObject({ ifsc: '', swift: 'KASITHBK' });
    expect(supplierBody({ ...v, payment: { ...v.payment, method: 'upi' } }, 'ifsc').payment).toMatchObject({ method: 'upi', ifsc: '', swift: '' });
    expect(supplierBody(v, 'ifsc').payment).not.toHaveProperty('accountMasked');
  });

  test('changing where a supplier is paid is flagged; first details on an "add later" supplier are not', () => {
    const v = supplierToInput(saved);
    expect(bankEdited(saved, v, 'ifsc')).toBe(false);
    expect(bankEdited(saved, { ...v, name: 'Om Auto' }, 'ifsc')).toBe(false);
    expect(bankEdited(saved, { ...v, payment: { ...v.payment, accountNumber: '999' } }, 'ifsc')).toBe(true);
    expect(bankEdited(saved, { ...v, payment: { ...v.payment, method: 'upi' } }, 'ifsc')).toBe(true);
    expect(bankEdited(saved, { ...v, payment: { ...v.payment, swift: 'KASITHBK' } }, 'swift')).toBe(true);
    expect(bankEdited({ ...saved, payment: { ...saved.payment, method: 'none' } }, v, 'ifsc')).toBe(false);
    expect(bankEdited(undefined, v, 'ifsc')).toBe(false);
  });

  test('requests: add, save, active, reveal', async () => {
    const post = jest.fn().mockResolvedValue({ supplier: saved, accountNumber: '1234567890' });
    const put = jest.fn().mockResolvedValue({ supplier: saved });
    const api = createSupplyApi({ http: { post, put } as unknown as Http });
    const body = supplierBody(supplierToInput(saved), 'ifsc');
    await api.createSupplier(body);
    expect(post).toHaveBeenLastCalledWith('/suppliers', body);
    await api.updateSupplier('s 1', body);
    expect(put).toHaveBeenCalledWith('/suppliers/s%201', body);
    await api.setSupplierActive('s1', false);
    expect(post).toHaveBeenLastCalledWith('/suppliers/s1/active', { active: false });
    expect(await api.revealAccount('s1')).toBe('1234567890');
    expect(post).toHaveBeenLastCalledWith('/suppliers/s1/account-number', {});
  });
});

describe('supplier enquiries', () => {
  const e: EnquiryFull = {
    id: 'e1', ref: 'EQ-1', status: 'sent', neededBy: '2026-12-10T00:00:00.000Z', deliverTo: 'Kochi', notes: 'Black *only*', showTargetPrice: true, contactName: 'Asha',
    createdByName: 'Asha', createdAt: '2026-12-06T20:00:00.000Z', updatedAt: '', closedAt: null, closedByName: '', closeNote: '', chosenSupplierRow: null,
    items: [{ id: 'i1', name: 'Fender_flare', brand: 'X', partNo: 'P1', fitment: 'Thar', qty: 1, unit: 'pcs', targetPaise: 125000, note: '', image: 'https://cdn.test/a.jpg', photos: [{ id: 'p', name: 'a' }] }],
    suppliers: [], best: {},
  };

  test('the WhatsApp message is RV web’s: three parts, India dates, typed markers neutralised', () => {
    const m = enquiryMessage(e, 'Om *Auto*');
    expect(m).toContain('*AUTOBACS INDIA*');
    expect(m).toContain('Ref: *EQ-1*');
    expect(m).toContain('Date: 7 Dec 2026'); // 20:00 UTC on the 6th is the 7th in India
    expect(m).toContain('Dear Om ∗Auto∗,');
    expect(m).toContain('*1. Fender‗flare*');
    expect(m).toContain('   Brand: X · Part no: P1');
    expect(m).toContain('   Qty: *1 pc*');
    expect(m).toContain('   Target price: ₹1,250 + GST per pc');
    expect(m).toContain('   Photo: https://cdn.test/a.jpg');
    expect(m).toContain('1 photo sent with this message');
    expect(m).toContain('Needed by: *10 Dec 2026*');
    expect(m).toContain('*REMARKS*\nBlack ∗only∗');
    expect(m).toContain('Asha · Procurement, Autobacs India');
    expect(enquiryMessage({ ...e, showTargetPrice: false })).not.toContain('Target price');
    expect(enquiryMessage(e)).toContain('Dear Sir/Madam,');
  });

  test('item photos: the `photo` field, ids encoded, and the private address each is read from', async () => {
    const upload = jest.fn().mockResolvedValue({ enquiry: e });
    const del = jest.fn().mockResolvedValue({ enquiry: e });
    const api = createSupplyApi({ http: { upload, del } as unknown as Http });
    const append = jest.spyOn(FormData.prototype, 'append');
    await api.addEnquiryPhotos('e 1', 'i/1', [{ uri: 'file:///a.jpg', mimeType: 'image/jpeg' }, { uri: 'file:///b.png', mimeType: 'image/png' }]);
    const fields = append.mock.calls.map((c) => c[0]);
    append.mockRestore();
    expect(fields).toEqual(['photo', 'photo']);
    expect(upload.mock.calls[0][0]).toBe('/supplier-enquiries/e%201/items/i%2F1/photos');
    await api.removeEnquiryPhoto('e1', 'p 1');
    expect(del).toHaveBeenCalledWith('/supplier-enquiries/e1/photos/p%201');
    expect(itemPhotoFiles('e1', e.items[0])[0]).toMatchObject({ id: 'p', url: '/api/v1/supplier-enquiries/e1/photos/p', mime: 'image/jpeg' });
    expect(itemPhotoFiles('e1', {})).toEqual([]);
  });

  test('demo: more than three photos, or a closed enquiry, is refused', async () => {
    const api = createMockSupplyApi();
    const one = { uri: 'file:///a.jpg', mimeType: 'image/jpeg' };
    await api.addEnquiryPhotos('e1', 'i1', [one, one]);
    await expect(api.addEnquiryPhotos('e1', 'i1', [one, one])).rejects.toMatchObject({ status: 400 });
    await api.closeEnquiry('e1', { note: '', chosenRowId: null });
    await expect(api.addEnquiryPhotos('e1', 'i1', [one])).rejects.toMatchObject({ status: 409 });
  });

  test('wa.me number and link', () => {
    expect(waNumber('98200 00000')).toBe('919820000000');
    expect(waNumber('098200 00000')).toBe('919820000000');
    expect(waNumber('+66 81 234 5678')).toBe('66812345678');
    expect(waNumber('12345')).toBe('');
    expect(whatsappLink('12345', 'hi')).toBe('');
    expect(whatsappLink('9820000000', 'a b')).toBe('https://wa.me/919820000000?text=a%20b');
  });

  test('requests: read, mark sent, close, reopen', async () => {
    const get = jest.fn().mockResolvedValue({ enquiry: e });
    const post = jest.fn().mockResolvedValue({ enquiry: e });
    const api = createSupplyApi({ http: { get, post } as unknown as Http });
    await api.enquiry('e1');
    expect(get).toHaveBeenCalledWith('/supplier-enquiries/e1');
    await api.markEnquirySent('e1', 'row 1');
    expect(post).toHaveBeenLastCalledWith('/supplier-enquiries/e1/suppliers/row%201/sent', {});
    await api.closeEnquiry('e1', { note: 'ordered', chosenRowId: null });
    expect(post).toHaveBeenLastCalledWith('/supplier-enquiries/e1/close', { note: 'ordered', chosenRowId: null });
    await api.reopenEnquiry('e1');
    expect(post).toHaveBeenLastCalledWith('/supplier-enquiries/e1/reopen', {});
  });
});

describe('typing in a supplier’s quote', () => {
  const { paiseText, quoteBody, quoteForm, quoteProblem } = jest.requireActual('../src/lib/enquiryQuote') as typeof import('../src/lib/enquiryQuote');
  const items = [{ id: 'i1', name: 'Fog lamp' }, { id: 'i2', name: 'Mud flap' }] as unknown as import('../src/api/supply').EnquiryFull['items'];
  const row = { note: 'Stock on Monday', quotes: [{ itemId: 'i1', unitPaise: 125050, gstRate: 18, gstIncluded: false, available: 'yes' as const, dispatchDays: 2, note: '' }] };

  test('paise show as rupees text without float maths', () => {
    expect([paiseText(125050), paiseText(45000), paiseText(5), paiseText(29), paiseText(null), paiseText(1.5)]).toEqual(['1250.50', '450', '0.05', '0.29', '', '']);
  });

  test('the form opens with what the server holds, one line per item', () => {
    const f = quoteForm({ items }, row);
    expect(f.note).toBe('Stock on Monday');
    expect(f.lines).toEqual([
      { itemId: 'i1', unitPrice: '1250.50', gstRate: 18, gstIncluded: false, available: 'yes', dispatchDays: '2', note: '' },
      { itemId: 'i2', unitPrice: '', gstRate: '', gstIncluded: false, available: '', dispatchDays: '', note: '' },
    ]);
  });

  test('the body is RV web’s: price as typed text, never a number the phone worked out', () => {
    const f = quoteForm({ items }, row);
    f.lines[1] = { ...f.lines[1], unitPrice: ' 450 ', available: 'partial', dispatchDays: ' 5 ', note: ' black only ' };
    expect(quoteBody({ ...f, note: '  ok ' })).toEqual({
      quotes: [
        { itemId: 'i1', unitPrice: '1250.50', gstRate: 18, gstIncluded: false, available: 'yes', dispatchDays: '2', note: '' },
        { itemId: 'i2', unitPrice: '450', gstRate: '', gstIncluded: false, available: 'partial', dispatchDays: '5', note: 'black only' },
      ],
      note: 'ok',
    });
  });

  test('a price or dispatch time that cannot be right is caught before sending', () => {
    const f = quoteForm({ items }, row);
    const name = (id: string) => (id === 'i1' ? 'Fog lamp' : 'Mud flap');
    expect(quoteProblem(f, name)).toBe('');
    expect(quoteProblem({ ...f, lines: [{ ...f.lines[0], unitPrice: '12.345' }] }, name)).toMatch(/Fog lamp/);
    expect(quoteProblem({ ...f, lines: [{ ...f.lines[0], unitPrice: '0' }] }, name)).toMatch(/price/);
    expect(quoteProblem({ ...f, lines: [{ ...f.lines[0], unitPrice: '₹1,250' }] }, name)).toBe('');
    expect(quoteProblem({ ...f, lines: [{ ...f.lines[0], dispatchDays: '400' }] }, name)).toMatch(/dispatch/);
    expect(quoteProblem({ ...f, lines: [{ ...f.lines[0], dispatchDays: '2.5' }] }, name)).toMatch(/dispatch/);
  });
});
