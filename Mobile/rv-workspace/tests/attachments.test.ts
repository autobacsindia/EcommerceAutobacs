import { addFiles, fileProblem, kindOf, MAX_ATTACHMENT_BYTES, uploadName, uploadType } from '../src/lib/attachments';
import { withPhoto } from '../src/api/tasks';
import { createDeskApi } from '../src/api/desk';
import { gstUploadFields, gstUploadProblem, replaceQuestion } from '../src/lib/gstInvoice';

const MB = 1024 * 1024;

describe('what a file claims to be (the server’s claimedKind)', () => {
  test('by its label, or by its name when the label says nothing', () => {
    expect(kindOf({ mimeType: 'image/jpeg' })).toBe('photo');
    expect(kindOf({ mimeType: 'image/webp' })).toBe('photo');
    expect(kindOf({ mimeType: 'application/x-pdf' })).toBe('pdf');
    expect(kindOf({ mimeType: '', name: 'Bill.PDF' })).toBe('pdf');
    expect(kindOf({ mimeType: 'application/octet-stream', name: 'a.png' })).toBe('photo');
    expect(kindOf({ mimeType: 'video/mp4' })).toBe('video');
    // A label that says something else wins over the name; unknown things are refused.
    expect(kindOf({ mimeType: 'application/zip', name: 'x.pdf' })).toBeNull();
    expect(kindOf({ mimeType: 'image/heic', name: 'x.heic' })).toBeNull();
    expect(kindOf({ mimeType: 'text/plain', name: 'x.txt' })).toBeNull();
  });
});

describe('one file', () => {
  test('wrong type and too big are refused in plain words', () => {
    expect(fileProblem({ uri: 'f', mimeType: 'image/jpeg', size: 2 * MB }, { pdf: true })).toBe('');
    expect(fileProblem({ uri: 'f', mimeType: 'application/pdf', name: 'b.pdf', size: MAX_ATTACHMENT_BYTES }, { pdf: true })).toBe('');
    expect(fileProblem({ uri: 'f', mimeType: 'application/pdf', name: 'b.pdf', size: MAX_ATTACHMENT_BYTES + 1 }, { pdf: true })).toBe('"b.pdf" is bigger than 10 MB. Choose a smaller file.');
    expect(fileProblem({ uri: 'f', mimeType: 'application/pdf', name: 'b.pdf' }, { pdf: false })).toBe('"b.pdf" is not a photo (JPG, PNG or WebP).');
    expect(fileProblem({ uri: 'f', mimeType: 'text/csv', name: 'x.csv' }, { pdf: true })).toBe('"x.csv" is not a photo (JPG, PNG, WebP) or a PDF.');
    // A size the phone cannot read is left to the server.
    expect(fileProblem({ uri: 'f', mimeType: 'image/png' }, { pdf: false })).toBe('');
  });

  test('the name and label sent with it', () => {
    expect(uploadType({ uri: 'f', mimeType: 'application/x-pdf' })).toBe('application/pdf');
    expect(uploadType({ uri: 'f', mimeType: '', name: 'a.PNG' })).toBe('image/png');
    expect(uploadType({ uri: 'f', mimeType: 'image/jpg' })).toBe('image/jpeg');
    expect(uploadName({ uri: 'f', mimeType: 'image/jpeg' }, 2, 1700)).toBe('photo-1700-2.jpg');
    expect(uploadName({ uri: 'f', mimeType: 'image/jpeg' }, 0, 1700)).toBe('photo-1700.jpg');
    expect(uploadName({ uri: 'f', mimeType: 'application/pdf', name: 'Om Auto bill #12.pdf' })).toBe('Om-Auto-bill-12.pdf');
    // The extension always matches the type sent, whatever the picked name says.
    expect(uploadName({ uri: 'f', mimeType: 'image/jpeg', name: 'IMG_1.HEIC' })).toBe('IMG_1.jpg');
    expect(uploadName({ uri: 'f', mimeType: 'application/pdf', name: '../../etc/passwd' })).toBe('passwd.pdf');
  });
});

describe('adding picked files', () => {
  const jpg = (uri: string, size = MB) => ({ uri, mimeType: 'image/jpeg', size });
  test('keeps what fits; says what was left out', () => {
    const r = addFiles([jpg('a')], [jpg('b'), { uri: 'c', mimeType: 'text/plain', name: 'c.txt' }, jpg('d')], { pdf: true, max: 5 });
    expect(r.files.map((f) => f.uri)).toEqual(['a', 'b', 'd']);
    expect(r.problem).toBe('"c.txt" is not a photo (JPG, PNG, WebP) or a PDF.');
  });
  test('the count and the 40 MB total', () => {
    expect(addFiles([jpg('a'), jpg('b')], [jpg('c')], { pdf: true, max: 2 })).toEqual({ files: [jpg('a'), jpg('b')], problem: 'Only 2 files can be attached here.' });
    const big = (uri: string) => jpg(uri, 9 * MB);
    const r = addFiles([big('1'), big('2'), big('3'), big('4')], [big('5')], { pdf: true, max: 20 });
    expect(r.files).toHaveLength(4);
    expect(r.problem).toBe('These files add up to more than 40 MB. Send fewer at a time.');
  });
  test('the same file twice is added once', () => {
    expect(addFiles([jpg('a')], [jpg('a')], { pdf: true, max: 5 }).files).toHaveLength(1);
  });
});

describe('the upload part', () => {
  test('a PDF stays a PDF; a camera photo is a JPEG (phone)', async () => {
    const parts: [string, unknown][] = [];
    const form = { append: (k: string, v: unknown) => parts.push([k, v]) } as unknown as FormData;
    await withPhoto(form, { uri: 'file:///b.pdf', mimeType: 'application/pdf', name: 'Bill 7.pdf', size: 10 }, false, 'bill', 1);
    await withPhoto(form, { uri: 'file:///p.jpg', mimeType: 'image/jpeg' }, false, 'bill', 2);
    expect(parts[0]).toEqual(['bill', { name: 'Bill-7.pdf', type: 'application/pdf', bytes: expect.any(Function) }]);
    expect(parts[1][1]).toMatchObject({ type: 'image/jpeg', bytes: expect.any(Function) });
    expect((parts[1][1] as { name: string }).name).toMatch(/^photo-\d+-2\.jpg$/);
  });
});

describe('GST invoice upload (RV web GstInvoiceCard)', () => {
  const pdf = { uri: 'file:///i.pdf', mimeType: 'application/pdf', name: 'INV-1.pdf', size: MB };
  const fresh = { uploaded: false, number: '', date: '', version: 0 };
  const there = { uploaded: true, number: 'INV/1', date: '2026-12-01', version: 3 };

  test('what stops the form', () => {
    const today = '2026-12-07';
    expect(gstUploadProblem(fresh, { number: ' ', date: today, note: '', file: pdf }, today)).toBe('Type the invoice number from Zoho.');
    expect(gstUploadProblem(fresh, { number: 'INV*1', date: today, note: '', file: pdf }, today)).toMatch(/letters, digits/);
    expect(gstUploadProblem(fresh, { number: 'INV/1', date: '2026-12-08', note: '', file: pdf }, today)).toBe('The invoice date cannot be in the future.');
    expect(gstUploadProblem(fresh, { number: 'INV/1', date: today, note: '', file: null }, today)).toBe('Attach the invoice PDF.');
    expect(gstUploadProblem(fresh, { number: 'INV/1', date: today, note: '', file: { ...pdf, mimeType: 'image/jpeg', name: 'a.jpg' } }, today)).toMatch(/Only a PDF/);
    expect(gstUploadProblem(fresh, { number: 'INV/1', date: today, note: '', file: { ...pdf, size: 11 * MB } }, today)).toBe('The PDF is too large (10 MB maximum).');
    expect(gstUploadProblem(fresh, { number: 'INV/1', date: today, note: '', file: pdf }, today)).toBe('');
    // Replacing: no new file is fine when the number or date changed; nothing changed is refused.
    expect(gstUploadProblem(there, { number: 'INV/1', date: '2026-12-01', note: '', file: null }, today)).toMatch(/Nothing changed/);
    expect(gstUploadProblem(there, { number: 'INV/2', date: '2026-12-01', note: '', file: null }, today)).toBe('');
  });

  test('the fields: replace + the version on screen only when one is already uploaded', () => {
    expect(gstUploadFields(fresh, { number: ' INV/1 ', date: '2026-12-01', note: 'ignored', file: pdf })).toEqual([['number', 'INV/1'], ['date', '2026-12-01']]);
    expect(gstUploadFields(there, { number: 'INV/2', date: '2026-12-02', note: ' wrong GSTIN ', file: pdf }))
      .toEqual([['number', 'INV/2'], ['date', '2026-12-02'], ['replace', 'true'], ['version', '3'], ['note', 'wrong GSTIN']]);
    expect(gstUploadFields(there, { number: 'INV/2', date: '2026-12-02', note: '', file: null }).map(([k]) => k)).toEqual(['number', 'date', 'replace', 'version']);
  });

  test('the question before a replace says nothing is emailed', () => {
    expect(replaceQuestion({ number: 'INV/1', sentCount: 1, customerEmail: 'a@b.c' }, { number: 'INV/1', date: '', note: '', file: pdf })).toMatch(/^Replace the PDF of GST invoice INV\/1.*Send again/);
    expect(replaceQuestion({ number: 'INV/1', sentCount: 0, customerEmail: '' }, { number: 'INV/2', date: '', note: '', file: null })).toMatch(/^Change the details/);
  });

  test('POST /gst-invoices/orders/:id as multipart with the PDF on `invoice`', async () => {
    const upload = jest.fn(async (_path: string, _form: FormData) => ({ invoice: { version: 4 } }));
    const api = createDeskApi({ http: { upload } as never, baseUrl: 'https://api.test/api/v1', downloadPdf: jest.fn(), isWeb: false });
    await expect(api.gstUpload('o/1', [['number', 'INV/2'], ['replace', 'true'], ['version', '3']], pdf)).resolves.toEqual({ version: 4 });
    expect(upload.mock.calls[0][0]).toBe('/gst-invoices/orders/o%2F1');
    const parts = (upload.mock.calls[0][1] as unknown as { getParts?: () => { fieldName: string; string?: string; uri?: string; type?: string; name?: string }[] }).getParts?.() ?? [];
    if (parts.length) {
      expect(parts.map((p) => p.fieldName)).toEqual(['number', 'replace', 'version', 'invoice']);
      expect(parts[3]).toMatchObject({ uri: 'file:///i.pdf', type: 'application/pdf', name: 'INV-1.pdf' });
    }
  });
});
