/**
 * Yearly salary statement — one employee's pay for an Indian financial year
 * (April → March), for loans, rent agreements and tax filing.
 *
 * Built ONLY from that employee's RELEASED payslips (the run was approved by an
 * admin; `releasedAt` is set then and cleared again if the run is re-opened), so a
 * draft or locked month can never show up. Every figure is the payslip snapshot —
 * nothing is recomputed from live salary rows, and the name/code printed come
 * from the latest payslip's snapshot, not the live profile.
 *
 * The caller passes the employee resolved from the session (routes /hr/me/...),
 * so there is no id anyone can swap for somebody else's.
 */
import PDFDocument from 'pdfkit';
import AppError from '../../../utils/AppError.js';
import payrollRepository from '../../../repositories/hr/payrollRepository.js';
import { companyInfo } from '../../../config/company.js';
import { loadLogo, pdfFonts } from '../../invoiceService.js';

const notFound = (message = 'No salary statement for this year') => new AppError(message, 404, { expose: true });

const FY_RE = /^(\d{4})-(\d{2})$/;

/** '2025-26' → { startYear: 2025, label: '2025-26', from: '2025-04', to: '2026-03' }, or null. */
export function parseFinancialYear(fy) {
  const m = FY_RE.exec(String(fy || ''));
  if (!m) return null;
  const startYear = Number(m[1]);
  if (startYear < 2000 || startYear > 2999 || Number(m[2]) !== (startYear + 1) % 100) return null;
  return { startYear, label: fyLabel(startYear), from: `${startYear}-04`, to: `${startYear + 1}-03` };
}

const fyLabel = (startYear) => `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;

/** 'YYYY-MM' → the financial year it belongs to ('2026-03' → '2025-26', '2026-04' → '2026-27'). */
export function financialYearOf(month) {
  const [y, m] = String(month).split('-').map(Number);
  return fyLabel(m >= 4 ? y : y - 1);
}

/** Financial years that have at least one released payslip, newest first. */
export async function listStatementYears(employeeId) {
  const months = await payrollRepository.releasedPayslipMonths(employeeId);
  return [...new Set(months.map(financialYearOf))].sort().reverse();
}

/**
 * The statement data. 404 when the year is malformed or has no released payslip
 * (same answer either way — nothing to hand out).
 */
export async function getSalaryStatement(employeeId, fy) {
  const year = parseFinancialYear(fy);
  if (!year) throw notFound();
  const slips = await payrollRepository.listReleasedPayslipsBetween(employeeId, { from: year.from, to: year.to });
  if (!slips.length) throw notFound();

  const rows = slips.map((p) => ({
    month: p.month,
    kind: p.kind || 'monthly',
    grossPaise: p.grossPaise || 0,
    deductionsPaise: p.deductionsPaise || 0,
    netPaise: p.netPaise || 0,
  }));
  // Integer paise only — no float drift in the totals.
  const totals = rows.reduce((t, r) => ({
    grossPaise: t.grossPaise + r.grossPaise,
    deductionsPaise: t.deductionsPaise + r.deductionsPaise,
    netPaise: t.netPaise + r.netPaise,
  }), { grossPaise: 0, deductionsPaise: 0, netPaise: 0 });
  const s = slips[slips.length - 1].snapshot || {};
  return {
    financialYear: year.label,
    from: year.from,
    to: year.to,
    employee: {
      name: s.name || '',
      employeeCode: s.employeeCode || '',
      designation: s.designation || '',
      panLast4: s.panLast4 || '',
      uan: s.uan || '',
    },
    rows,
    totals,
    monthsCount: new Set(rows.map((r) => r.month)).size,
  };
}

export const statementFileName = (st) => `Salary-statement-FY${st.financialYear}-${st.employee.employeeCode || 'employee'}.pdf`;

// ── PDF ──────────────────────────────────────────────────────────────────────
const { HAS_UNICODE, FONT, FONT_BOLD, CURRENCY, unicodeFonts } = pdfFonts;
const C = { ink: '#111a16', body: '#3b4641', muted: '#6b7671', line: '#dfe5e2', zebra: '#f5f8f6', band: '#0d1612', brand: '#0a5c33' };
const money = (paise) => `${CURRENCY} ${(Number(paise || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const monthText = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });

export async function renderStatementPdf(st, { generatedAt = new Date() } = {}) {
  const logo = await loadLogo();
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: 0, info: { Title: `Salary statement FY ${st.financialYear}` } });
      if (HAS_UNICODE) {
        doc.registerFont('body', unicodeFonts.regular);
        doc.registerFont('bold', unicodeFonts.bold);
      }
      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const W = 595.28; const L = 42; const R = W - 42; const BOTTOM = 841.89 - 60;
      doc.rect(0, 0, W, 96).fill(C.band);
      if (logo) {
        try {
          const img = doc.openImage(logo);
          const sc = Math.min(140 / img.width, 42 / img.height);
          doc.image(logo, L, 24, { width: img.width * sc, height: img.height * sc });
        } catch { /* the company name below still identifies it */ }
      }
      doc.font(FONT).fontSize(8.5).fillColor('#a9b8b0').text(companyInfo.name, L, 72);
      doc.font(FONT_BOLD).fontSize(18).fillColor('#fff').text('SALARY STATEMENT', 240, 26, { width: R - 240, align: 'right' });
      doc.font(FONT).fontSize(9).fillColor('#cfd9d4')
        .text(`Financial year ${st.financialYear} (${monthText(st.from)} – ${monthText(st.to)})`, 240, 54, { width: R - 240, align: 'right' });

      let y = 116;
      const e = st.employee;
      const facts = [
        ['Name', e.name || '—'], ['Employee code', e.employeeCode || '—'],
        ['Designation', e.designation || '—'], ['PAN', e.panLast4 ? `•••• ${e.panLast4}` : '—'],
        ['UAN', e.uan || '—'], ['Months paid', String(st.monthsCount)],
      ];
      doc.fontSize(9);
      facts.forEach(([k, v], i) => {
        const x = i % 2 ? 310 : L; const yy = y + Math.floor(i / 2) * 16;
        doc.font(FONT).fillColor(C.muted).text(k, x, yy, { width: 110 });
        doc.font(FONT_BOLD).fillColor(C.ink).text(HAS_UNICODE ? v : v.replace(/•/g, '*'), x + 112, yy, { width: 150 });
      });
      y += Math.ceil(facts.length / 2) * 16 + 16;

      const cols = [
        { label: 'Month', x: L + 8, w: 170, align: 'left' },
        { label: 'Gross earnings', x: L + 180, w: 100, align: 'right' },
        { label: 'Deductions', x: L + 290, w: 100, align: 'right' },
        { label: 'Net pay', x: L + 400, w: R - L - 408, align: 'right' },
      ];
      const header = () => {
        doc.rect(L, y, R - L, 20).fill(C.zebra);
        doc.font(FONT_BOLD).fontSize(8.5).fillColor(C.ink);
        cols.forEach((c) => doc.text(c.label, c.x, y + 6, { width: c.w, align: c.align }));
        y += 26;
      };
      header();
      for (const r of st.rows) {
        if (y > BOTTOM - 40) { doc.addPage(); y = 50; header(); }
        const label = r.kind === 'final_settlement' ? `${monthText(r.month)} (final settlement)` : monthText(r.month);
        const cells = [label, money(r.grossPaise), money(r.deductionsPaise), money(r.netPaise)];
        doc.font(FONT).fontSize(9).fillColor(C.body);
        cols.forEach((c, i) => doc.text(cells[i], c.x, y, { width: c.w, align: c.align }));
        y += 14;
        doc.moveTo(L, y).lineTo(R, y).strokeColor(C.line).lineWidth(0.5).stroke();
        y += 6;
      }
      if (y > BOTTOM - 40) { doc.addPage(); y = 50; }
      y += 4;
      const totals = ['Total for the year', money(st.totals.grossPaise), money(st.totals.deductionsPaise), money(st.totals.netPaise)];
      doc.font(FONT_BOLD).fontSize(10).fillColor(C.brand);
      cols.forEach((c, i) => doc.text(totals[i], c.x, y, { width: c.w, align: c.align }));

      const issued = generatedAt.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });
      doc.font(FONT).fontSize(7.5).fillColor(C.muted)
        .text(`Computer-generated on ${issued} from released payslips only; no signature needed. Each month's details are on that month's payslip. Questions: please ask HR.`, L, BOTTOM + 10, { width: R - L });
      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
