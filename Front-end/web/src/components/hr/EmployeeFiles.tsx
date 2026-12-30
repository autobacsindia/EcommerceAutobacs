'use client';

import { useRef, useState, type FormEvent } from 'react';
import { FileDown, FileText, Upload } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { hrApi, payslipPdfUrl } from '@/lib/hr/api';
import { hrKeys } from '@/lib/hr/keys';
import { describeHrError } from '@/lib/hr/errors';
import { dayLabel, monthLabel, paise } from '@/lib/hr/format';
import type { EmployeeDocument, EmployeeDocumentKind, PayslipRow } from '@/lib/hr/types';
import StatusChip from './StatusChip';
import { useHrList } from './useHrList';
import { HrErrorState, HrLoadMore, HrLoading, hrBtnGhost, hrBtnPrimary, hrCard, hrInput } from './HrStates';
import { showActionMessage } from '@/components/ui/ActionMessage';
import { documentMessage, nameOf } from './hrMessages';

export const DOC_KIND_LABEL: Record<EmployeeDocumentKind, string> = {
  offer_letter: 'Offer letter',
  appointment_letter: 'Appointment letter',
  pan: 'PAN card',
  aadhaar: 'Aadhaar',
  bank_proof: 'Bank proof (cheque/passbook)',
  photo: 'Photo',
  resume: 'Resume',
  education: 'Education certificate',
  experience: 'Experience letter',
  relieving_letter: 'Relieving letter',
  medical_certificate: 'Medical certificate',
  other: 'Other',
};
const KINDS = Object.keys(DOC_KIND_LABEL) as EmployeeDocumentKind[];
/** Mirrors the server's limits (services/hr/documents): the server checks the real file again. */
export const DOC_MAX_BYTES = 10 * 1024 * 1024;
export const DOC_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];

export function checkDocFile(file: File | null): string | null {
  if (!file) return 'Choose a file.';
  if (!DOC_TYPES.includes(file.type)) return 'Use a PDF or a photo (JPG, PNG or WebP).';
  if (file.size > DOC_MAX_BYTES) return 'That file is too big. Documents can be up to 10 MB.';
  return null;
}

const sizeLabel = (b: number) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

function UploadForm({ employeeId, onDone }: { employeeId: string; onDone: () => void }) {
  const qc = useQueryClient();
  const [kind, setKind] = useState<EmployeeDocumentKind>('offer_letter');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const m = useMutation({
    mutationFn: () => hrApi.uploadDocument(employeeId, file as File, kind, note.trim()),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: hrKeys.documents(employeeId) });
      showActionMessage(documentMessage(employeeId, nameOf(qc, employeeId), DOC_KIND_LABEL[kind], file?.name ?? 'the file'));
      onDone();
    },
    onError: (err) => setError(describeHrError(err).message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const bad = checkDocFile(file);
    if (bad) { setError(bad); return; }
    setError(null);
    m.mutate();
  };
  const busy = m.isPending;
  return (
    <form noValidate onSubmit={submit} aria-label="Upload a document" className="mb-3 grid gap-2 rounded-lg border border-gray-200 bg-gray-50 p-3 sm:grid-cols-3">
      <label className="text-xs text-gray-600">What is it
        <select value={kind} onChange={(e) => setKind(e.target.value as EmployeeDocumentKind)} className={hrInput} disabled={busy}>
          {KINDS.map((k) => <option key={k} value={k}>{DOC_KIND_LABEL[k]}</option>)}
        </select>
      </label>
      <label className="text-xs text-gray-600">File (PDF or photo, up to 10 MB)
        <input ref={inputRef} type="file" accept={DOC_TYPES.join(',')} onChange={(e) => setFile(e.target.files?.[0] ?? null)} className={`${hrInput} py-1.5`} disabled={busy} />
      </label>
      <label className="text-xs text-gray-600">Note (optional)
        <input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} className={hrInput} disabled={busy} />
      </label>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-3">
        <button type="submit" className={hrBtnPrimary} disabled={busy}>{busy ? 'Uploading…' : 'Upload'}</button>
        <button type="button" className={hrBtnGhost} disabled={busy} onClick={onDone}>Cancel</button>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      </div>
    </form>
  );
}

function DocRow({ d }: { d: EmployeeDocument }) {
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = async () => {
    // Open the tab inside the click (popup blockers), then point it at the 5-minute private link.
    const tab = window.open('', '_blank');
    setOpening(true);
    setError(null);
    try {
      const { url } = await hrApi.documentUrl(d.id);
      if (tab) { tab.opener = null; tab.location.href = url; } else window.location.assign(url);
    } catch (err) {
      tab?.close();
      setError(describeHrError(err).message);
    } finally {
      setOpening(false);
    }
  };
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
      <span className="min-w-0">
        <span className="block font-medium text-gray-900">{DOC_KIND_LABEL[d.kind] ?? d.kind}</span>
        <span className="block truncate text-xs text-gray-500">{d.fileName} · {sizeLabel(d.sizeBytes)} · {dayLabel(String(d.createdAt).slice(0, 10))}{d.note ? ` · ${d.note}` : ''}</span>
      </span>
      <button type="button" className={hrBtnGhost} disabled={opening} onClick={open} aria-label={`Open ${DOC_KIND_LABEL[d.kind] ?? d.kind}`}>
        <FileText className="h-4 w-4" aria-hidden="true" /> {opening ? 'Opening…' : 'Open'}
      </button>
      {error && <p role="alert" className="w-full text-sm text-red-700">{error}</p>}
    </li>
  );
}

/** Offer letter, ID proofs, certificates — kept in private storage; each open is a short-lived link. */
export function EmployeeDocuments({ employeeId, readOnly = false }: { employeeId: string; readOnly?: boolean }) {
  const [uploading, setUploading] = useState(false);
  const list = useHrList<EmployeeDocument>(hrKeys.documents(employeeId), (cursor) => hrApi.employeeDocuments(employeeId, cursor));
  return (
    <section className={`${hrCard} p-4`} aria-labelledby="hr-docs">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 id="hr-docs" className="font-bold text-gray-900">Documents</h2>
        {!readOnly && !uploading && <button type="button" className={hrBtnGhost} onClick={() => setUploading(true)}><Upload className="h-4 w-4" aria-hidden="true" /> Upload</button>}
      </div>
      {uploading && <UploadForm employeeId={employeeId} onDone={() => setUploading(false)} />}
      {list.isError ? <HrErrorState error={list.error} onRetry={() => list.refetch()} /> : list.isPending ? <HrLoading /> : !list.rows.length ? (
        <p className="text-sm text-gray-500">No documents yet.</p>
      ) : (
        <>
          <ul className="divide-y divide-gray-100">{list.rows.map((d) => <DocRow key={d.id} d={d} />)}</ul>
          <HrLoadMore hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()} />
        </>
      )}
    </section>
  );
}

/** Every payslip this person has had, newest month first, with the PDF. Read-only: pay is changed in Payroll. */
export function EmployeePayslips({ employeeId }: { employeeId: string }) {
  const list = useHrList<PayslipRow>(hrKeys.employeePayslips(employeeId), (cursor) => hrApi.employeePayslips(employeeId, cursor));
  return (
    <section className={`${hrCard} p-4`} aria-labelledby="hr-payslips">
      <h2 id="hr-payslips" className="mb-2 font-bold text-gray-900">Payslips</h2>
      {list.isError ? <HrErrorState error={list.error} onRetry={() => list.refetch()} /> : list.isPending ? <HrLoading /> : !list.rows.length ? (
        <p className="text-sm text-gray-500">No payslips yet. They appear here once a payroll month is prepared.</p>
      ) : (
        <>
          <ul className="divide-y divide-gray-100">
            {list.rows.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span>
                  <span className="font-medium text-gray-900">{monthLabel(p.month)}</span>{' '}
                  {!p.released && <StatusChip tone="warn">Not released</StatusChip>}
                  <span className="block text-xs text-gray-500">Take-home {paise(p.netPaise)} · Gross {paise(p.grossPaise)}</span>
                </span>
                <a href={payslipPdfUrl(employeeId, p.id)} className={hrBtnGhost} target="_blank" rel="noopener noreferrer" aria-label={`Payslip PDF for ${monthLabel(p.month)}`}>
                  <FileDown className="h-4 w-4" aria-hidden="true" /> PDF
                </a>
              </li>
            ))}
          </ul>
          <HrLoadMore hasMore={!!list.hasNextPage} loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()} />
        </>
      )}
    </section>
  );
}
