/** Employee documents (list, client checks, upload, open via short link) and payslip history. */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { ApiError } from '@/lib/api-types';
import { EmployeeDocuments, EmployeePayslips, checkDocFile } from './EmployeeFiles';
import { wrap } from './testUtils';

const employeeDocuments = jest.fn();
const uploadDocument = jest.fn();
const documentUrl = jest.fn();
const employeePayslips = jest.fn();
const mockTold = jest.fn();
jest.mock('@/components/ui/ActionMessage', () => ({ ...jest.requireActual('@/components/ui/ActionMessage'), showActionMessage: (m: unknown) => mockTold(m) }));
beforeEach(() => mockTold.mockReset());
jest.mock('@/lib/hr/api', () => ({
  HR_PAGE_SIZE: 25,
  payslipPdfUrl: (e: string, id: string) => `/api/v1/hr/employees/${e}/payslips/${id}/pdf`,
  hrApi: {
    employeeDocuments: (...a: unknown[]) => employeeDocuments(...a),
    uploadDocument: (...a: unknown[]) => uploadDocument(...a),
    documentUrl: (...a: unknown[]) => documentUrl(...a),
    employeePayslips: (...a: unknown[]) => employeePayslips(...a),
  },
}));

const doc = { id: 'D1', employee: 'E1', kind: 'offer_letter', fileName: 'offer.pdf', mimeType: 'application/pdf', sizeBytes: 200_000, note: '', createdAt: '2026-12-01T05:00:00Z' };
const pdf = (size = 1000, type = 'application/pdf') => {
  const f = new File(['x'], 'a.pdf', { type });
  Object.defineProperty(f, 'size', { value: size });
  return f;
};

beforeEach(() => { [employeeDocuments, uploadDocument, documentUrl, employeePayslips].forEach((f) => f.mockReset()); });

it('checks the file before sending', () => {
  expect(checkDocFile(null)).toMatch(/choose a file/i);
  expect(checkDocFile(pdf(1000, 'application/zip'))).toMatch(/pdf or a photo/i);
  expect(checkDocFile(pdf(11 * 1024 * 1024))).toMatch(/too big/i);
  expect(checkDocFile(pdf(1000))).toBeNull();
});

it('lists documents and opens one through a short-lived link', async () => {
  employeeDocuments.mockResolvedValue({ items: [doc], nextCursor: null });
  documentUrl.mockResolvedValue({ url: 'https://private.test/offer.pdf' });
  const tab = { opener: {}, location: { href: '' }, close: jest.fn() };
  const openSpy = jest.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
  wrap(<EmployeeDocuments employeeId="E1" />);
  expect(await screen.findByText('Offer letter')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /open offer letter/i }));
  await waitFor(() => expect(tab.location.href).toBe('https://private.test/offer.pdf'));
  expect(tab.opener).toBeNull();
  openSpy.mockRestore();
});

it('uploads with the chosen kind and shows the new list after the server confirms', async () => {
  employeeDocuments.mockResolvedValueOnce({ items: [], nextCursor: null }).mockResolvedValue({ items: [doc], nextCursor: null });
  uploadDocument.mockResolvedValue({ document: doc });
  wrap(<EmployeeDocuments employeeId="E1" />);
  fireEvent.click(await screen.findByRole('button', { name: /^upload$/i }));
  fireEvent.click(screen.getByRole('button', { name: /^upload$/i }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/choose a file/i);
  const file = pdf(1000);
  fireEvent.change(screen.getByLabelText(/^file/i), { target: { files: [file] } });
  fireEvent.change(screen.getByLabelText(/what is it/i), { target: { value: 'aadhaar' } });
  fireEvent.click(screen.getByRole('button', { name: /^upload$/i }));
  await waitFor(() => expect(uploadDocument).toHaveBeenCalledWith('E1', file, 'aadhaar', ''));
  await waitFor(() => expect(mockTold).toHaveBeenCalledWith(expect.objectContaining({ title: expect.stringMatching(/ added for this person$/), detail: expect.stringContaining('a.pdf') })));
  expect(await screen.findByText('Offer letter')).toBeTruthy();
});

it('shows the server refusal on upload (e.g. storage not set up)', async () => {
  employeeDocuments.mockResolvedValue({ items: [], nextCursor: null });
  uploadDocument.mockRejectedValue(Object.assign(new Error('Private file storage is not set up here'), { status: 503 }));
  wrap(<EmployeeDocuments employeeId="E1" />);
  fireEvent.click(await screen.findByRole('button', { name: /^upload$/i }));
  fireEvent.change(screen.getByLabelText(/^file/i), { target: { files: [pdf(1000)] } });
  fireEvent.click(screen.getByRole('button', { name: /^upload$/i }));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(mockTold).not.toHaveBeenCalled();
});

it('read-only for someone who has left', async () => {
  employeeDocuments.mockResolvedValue({ items: [doc], nextCursor: null });
  wrap(<EmployeeDocuments employeeId="E1" readOnly />);
  expect(await screen.findByText('Offer letter')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^upload$/i })).toBeNull();
});

it('lists payslips with PDF links and marks unreleased months', async () => {
  employeePayslips.mockResolvedValue({
    items: [
      { id: 'P2', month: '2026-11', employee: 'E1', name: 'Ravi', employeeCode: 'E7', grossPaise: 3000000, deductionsPaise: 200000, netPaise: 2800000, warnings: [], released: false, payoutRequest: null },
      { id: 'P1', month: '2026-10', employee: 'E1', name: 'Ravi', employeeCode: 'E7', grossPaise: 3000000, deductionsPaise: 200000, netPaise: 2800000, warnings: [], released: true, payoutRequest: 'R1' },
    ],
    nextCursor: null,
  });
  wrap(<EmployeePayslips employeeId="E1" />);
  expect(await screen.findAllByText(/take-home ₹28,000/i)).toHaveLength(2);
  expect(screen.getAllByText('Not released')).toHaveLength(1);
  expect(screen.getAllByRole('link', { name: /payslip pdf/i })[1]).toHaveAttribute('href', '/api/v1/hr/employees/E1/payslips/P1/pdf');
});

it('payslips: error state', async () => {
  employeePayslips.mockRejectedValue(new ApiError(500, 'x', '/x'));
  wrap(<EmployeePayslips employeeId="E1" />);
  expect(await screen.findByRole('alert')).toBeTruthy();
});
