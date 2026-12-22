/**
 * Printed barcode labels for the supplier's own stock (Autobacs Partner app).
 * Suppliers run their own inventory (owner, 2026-12-09); a label with the
 * product's code lets them scan it back in "Receive stock" / "Stock count".
 *
 * Flow: the app POSTs what it wants printed (Bearer) → we check every item and
 * return a link valid for 10 minutes → the app opens it in the phone's browser,
 * which shows the PDF and can print or share it. The link carries a signed
 * token (its own key and audience, never a sign-in token), bound to the
 * account's sessionVersion, so "sign out everywhere" kills it too.
 *
 * READ-ONLY and supplier-side only: nothing here changes a listing or stock.
 * The barcode is the product's own barcode, else its SKU — exactly what the
 * app's scanner matches — and is checked to be wide enough to scan at the
 * chosen label size before any link is made.
 *
 * Two more kinds of label (2026-12-22):
 *   code: 'qr'   the same product code as a QR instead of bars
 *   units: {…}   one QR per UNIT of a serial-tracked product; the QR holds the
 *                unit's serial number, so scanning it opens that exact unit
 */
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import stockRepo from '../../repositories/supplierStockRepository.js';
import listingRepo from '../../repositories/supplierListingRepository.js';
import accounts, { SUPPLIER_ACCOUNT_STATUS as S } from '../../repositories/supplierAccountRepository.js';
import { getActiveSecrets, getPrimarySecret } from '../../utils/jwtSecretManager.js';
import { pdfFonts } from '../invoiceService.js';
import {
  LABEL_LINK_TTL_SECONDS, LABEL_LINK_AUDIENCE, LABEL_KEY_LABEL, LABEL_MAX_ITEMS,
  LABEL_MAX_COPIES, LABEL_MAX_TOTAL, LABEL_MAX_UNIT_IDS, LABEL_MIN_MODULE_MM,
} from '../../config/supplierPortal.js';
import { encodable, moduleCount, widths, QUIET_MODULES } from './code128.js';
import { fail } from './errors.js';

const PT = 72 / 25.4; // points per mm
const A4 = { w: 210, h: 297 };

/**
 * Label stock sold in India, by the sheet makers' standard layouts (mm).
 * a4-24 = 63.5 × 33.9 (Avery L7159 layout), a4-65 = 38.1 × 21.2 (L7651),
 * roll = one 50 × 25 label per page for a thermal label printer.
 */
export const LABEL_FORMATS = Object.freeze({
  'a4-24': { page: A4, cols: 3, rows: 8, w: 63.5, h: 33.9, left: 7.25, top: 12.9, gapX: 2.5, gapY: 0, pad: 2, nameLines: 2, size: 7 },
  'a4-65': { page: A4, cols: 5, rows: 13, w: 38.1, h: 21.2, left: 4.75, top: 10.7, gapX: 2.5, gapY: 0, pad: 1.2, nameLines: 1, size: 5.5 },
  'roll-50x25': { page: { w: 50, h: 25 }, cols: 1, rows: 1, w: 50, h: 25, left: 0, top: 0, gapX: 0, gapY: 0, pad: 1.5, nameLines: 2, size: 6.5 },
});
const perPage = (f) => f.cols * f.rows;

const isId = (v) => typeof v === 'string' && mongoose.isValidObjectId(v) && /^[a-f0-9]{24}$/i.test(v);
const intIn = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;

const oneOfSources = 'Choose which units to print: one receive, one product, or a list of units.';

/**
 * Which units to label — exactly one of:
 *   { moveId }     every unit of one stock change ("print what I just received")
 *   { listingId }  every unit of one product that is in stock
 *   { ids }        picked units (≤ LABEL_MAX_UNIT_IDS)
 */
function unitSource(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail(400, 'BAD_ITEM', oneOfSources);
  const { moveId, listingId, ids } = input;
  if ([moveId, listingId, ids].filter((v) => v !== undefined).length !== 1) throw fail(400, 'BAD_ITEM', oneOfSources);
  if (ids !== undefined) {
    if (!Array.isArray(ids) || !ids.length || !ids.every(isId)) throw fail(400, 'BAD_ITEM', oneOfSources);
    const unique = [...new Set(ids.map((v) => v.toLowerCase()))];
    if (unique.length > LABEL_MAX_UNIT_IDS) throw fail(400, 'TOO_MANY_ITEMS', `Pick up to ${LABEL_MAX_UNIT_IDS} units at a time.`);
    return { ids: unique };
  }
  if (!isId(moveId ?? listingId)) throw fail(400, 'BAD_ITEM', oneOfSources);
  return moveId !== undefined ? { moveId } : { listingId };
}

/**
 * Check and tidy a label request. Same item twice → one row with the copies
 * added. Throws 400 with a plain sentence on anything wrong.
 */
export function normalizeRequest(input = {}) {
  const format = String(input.format || 'a4-24');
  const f = LABEL_FORMATS[format];
  if (!f) throw fail(400, 'BAD_FORMAT', 'Choose a label size.');
  const skip = input.skip == null ? 0 : Number(input.skip);
  if (!intIn(skip, 0, perPage(f) - 1)) throw fail(400, 'BAD_SKIP', `Start at a label from 1 to ${perPage(f)}.`);
  const mrp = input.mrp !== false;
  const code = input.code === undefined ? 'bar' : input.code;
  if (!['bar', 'qr'].includes(code)) throw fail(400, 'BAD_FORMAT', 'Choose barcode or QR code.');
  if (input.units !== undefined) {
    if (input.items !== undefined && input.items?.length) throw fail(400, 'BAD_ITEM', 'Print products or units, not both at once.');
    // How many units is known only after reading them (resolveLabels).
    return { format, skip: perPage(f) === 1 ? 0 : skip, mrp, code: 'qr', units: unitSource(input.units), items: [], total: 0 };
  }
  if (!Array.isArray(input.items) || input.items.length === 0) throw fail(400, 'NO_ITEMS', 'Pick at least one product.');
  if (input.items.length > LABEL_MAX_ITEMS) throw fail(400, 'TOO_MANY_ITEMS', `Up to ${LABEL_MAX_ITEMS} products at a time.`);

  const merged = new Map();
  for (const raw of input.items) {
    const listingId = raw?.listingId;
    const variantId = raw?.variantId ?? null;
    const copies = Number(raw?.copies ?? 1);
    if (!isId(listingId) || (variantId !== null && !isId(variantId))) throw fail(400, 'BAD_ITEM', 'One of the products could not be found.');
    if (!intIn(copies, 1, LABEL_MAX_COPIES)) throw fail(400, 'BAD_COPIES', `Copies must be 1 to ${LABEL_MAX_COPIES}.`);
    const key = `${listingId}:${variantId || ''}`;
    const prev = merged.get(key);
    merged.set(key, { listingId, variantId, copies: (prev?.copies || 0) + copies });
  }
  const items = [...merged.values()];
  for (const it of items) it.copies = Math.min(it.copies, LABEL_MAX_COPIES);
  const total = items.reduce((n, it) => n + it.copies, 0);
  if (total > LABEL_MAX_TOTAL) throw fail(400, 'TOO_MANY_LABELS', `Up to ${LABEL_MAX_TOTAL} labels at a time.`);
  return { format, skip: f.cols * f.rows === 1 ? 0 : skip, mrp, code, units: null, items, total };
}

/** Usable barcode width on one label, in mm. */
const barWidthMm = (f) => f.w - 2 * f.pad;

/** null when `code` scans at this size, else the problem code. `kind`: 'bar' | 'qr'. */
export function codeProblem(code, format, kind = 'bar') {
  if (!code) return 'NO_CODE';
  if (!encodable(code)) return 'BAD_CODE';
  // A 60-character SKU as a QR still has modules over 0.4 mm on the smallest label.
  if (kind === 'qr') return null;
  return barWidthMm(LABEL_FORMATS[format]) / moduleCount(code) < LABEL_MIN_MODULE_MM ? 'CODE_TOO_LONG' : null;
}

const PROBLEM_TEXT = {
  NOT_FOUND: 'This product was not found.',
  NO_CODE: 'No barcode or SKU. Add one to the product first.',
  BAD_CODE: 'The barcode or SKU has characters a barcode cannot hold (use letters, numbers and - . /).',
  CODE_TOO_LONG: 'The code is too long for this label size. Pick a bigger label.',
};

/**
 * Turn the request into printable labels from the supplier's OWN listings.
 * Returns { labels, problems } — a problem names the item and why.
 */
export async function resolveLabels(ownerId, req) {
  if (req.units) return { labels: await unitLabels(ownerId, req), problems: [] };
  const ids = [...new Set(req.items.map((it) => it.listingId))];
  const rows = await listingRepo.labelRows(ownerId, ids);
  const byId = new Map(rows.map((r) => [String(r._id), r]));
  const labels = [];
  const problems = [];
  for (const it of req.items) {
    const row = byId.get(it.listingId);
    const v = row && it.variantId ? (row.variants || []).find((x) => String(x._id) === it.variantId) : null;
    const name = row?.title || '';
    const variantName = v?.name || '';
    let problem = null;
    let code = '';
    if (!row || (it.variantId && !v)) problem = 'NOT_FOUND';
    else {
      code = v ? (v.barcode || v.sku || '') : (row.barcode || row.sku || '');
      problem = codeProblem(code, req.format, req.code);
    }
    if (problem) {
      problems.push({ listingId: it.listingId, variantId: it.variantId, name, variantName, reason: problem, message: PROBLEM_TEXT[problem] });
      continue;
    }
    // A product-level MRP is only printed on the product itself: variants can
    // differ in price, and a wrong MRP on a pack is a legal problem.
    const mrpPaise = req.mrp && !v && !(row.variants || []).length ? row.mrpPaise || null : null;
    labels.push({ name, variantName, code, mrpPaise, copies: it.copies });
  }
  return { labels, problems };
}

/** One label per unit, from the supplier's OWN serial records, oldest first. */
async function unitLabels(ownerId, req) {
  const { moveId, listingId, ids } = req.units;
  let units = [];
  if (ids) units = await stockRepo.unitsByIds(ownerId, ids);
  else if (listingId) units = await stockRepo.unitsInStock(ownerId, listingId, LABEL_MAX_TOTAL + 1);
  else {
    const move = await stockRepo.findMove(ownerId, moveId);
    if (move?.serials?.length) units = await stockRepo.unitsByKeys(ownerId, move.serials);
  }
  if (!units.length || (ids && units.length !== ids.length)) throw fail(400, 'NO_ITEMS', 'No units with serial numbers were found to print.');
  if (units.length > LABEL_MAX_TOTAL) throw fail(400, 'TOO_MANY_LABELS', `This product has more than ${LABEL_MAX_TOTAL} units. Print them a receive at a time.`);
  const rows = await listingRepo.labelRows(ownerId, [...new Set(units.map((u) => String(u.listing)))]);
  const byId = new Map(rows.map((r) => [String(r._id), r]));
  return units.map((u) => {
    const row = byId.get(String(u.listing));
    const v = u.variantId ? (row?.variants || []).find((x) => String(x._id) === String(u.variantId)) : null;
    const mrpPaise = req.mrp && !(row?.variants || []).length ? row?.mrpPaise || null : null;
    return { name: row?.title || '', variantName: v?.name || '', code: u.serial, mrpPaise, copies: 1 };
  });
}

// ── the signed link ─────────────────────────────────────────────────────────
const deriveKey = (secret) => crypto.createHmac('sha256', secret).update(LABEL_KEY_LABEL).digest('hex');

export function signLabelToken(account, req) {
  const { secret, kid } = getPrimarySecret();
  return jwt.sign(
    {
      sid: String(account._id),
      sv: account.sessionVersion || 0,
      f: req.format,
      s: req.skip,
      m: req.mrp ? 1 : 0,
      ...(req.code === 'qr' ? { c: 'qr' } : {}),
      ...(req.units ? { u: req.units } : {}),
      i: req.items.map((it) => [it.listingId, it.variantId || '', it.copies]),
    },
    deriveKey(secret),
    { algorithm: 'HS256', audience: LABEL_LINK_AUDIENCE, expiresIn: LABEL_LINK_TTL_SECONDS, header: { kid } },
  );
}

const expired = () => fail(410, 'LINK_EXPIRED', 'This label link has expired. Open Print labels in the app again.');

function verifyLabelToken(token) {
  let decoded;
  try {
    const kid = jwt.decode(token, { complete: true })?.header?.kid || 'current';
    const base = getActiveSecrets().find((s) => s.version === kid);
    if (!base) throw new Error('unknown key');
    decoded = jwt.verify(token, deriveKey(base.secret), { algorithms: ['HS256'], audience: LABEL_LINK_AUDIENCE });
  } catch {
    throw expired();
  }
  if (!isId(decoded.sid) || !Array.isArray(decoded.i)) throw expired();
  return decoded;
}

const pagesFor = (req, total) => Math.ceil((req.skip + total) / perPage(LABEL_FORMATS[req.format]));

/**
 * POST /partner/labels — check everything and hand back a 10-minute link.
 * 400 LABELS_NOT_READY lists the items that cannot be printed, and why.
 */
export async function link(account, input) {
  const req = normalizeRequest(input);
  const { labels, problems } = await resolveLabels(account._id, req);
  if (problems.length) {
    throw fail(400, 'LABELS_NOT_READY', problems.length === 1 ? problems[0].message : `${problems.length} products cannot be printed yet.`, { problems });
  }
  const token = signLabelToken(account, req);
  const total = labels.reduce((n, l) => n + l.copies, 0);
  return {
    path: `/partner/labels/file?t=${encodeURIComponent(token)}`,
    expiresAt: new Date(Date.now() + LABEL_LINK_TTL_SECONDS * 1000).toISOString(),
    labels: total,
    pages: pagesFor(req, total),
  };
}

/** GET /partner/labels/file?t= — the PDF, or a plain-sentence error. */
export async function file(token) {
  if (typeof token !== 'string' || !token || token.length > 8000) throw expired();
  const d = verifyLabelToken(token);
  const account = await accounts.findById(d.sid);
  if (!account || (account.sessionVersion || 0) !== d.sv || ![S.APPROVED, S.SUSPENDED].includes(account.status)) {
    throw fail(401, 'SIGNED_OUT', 'Please sign in to the app again and reopen Print labels.');
  }
  const req = normalizeRequest({
    format: d.f, skip: d.s, mrp: d.m === 1, code: d.c,
    ...(d.u ? { units: d.u } : { items: d.i.map(([listingId, variantId, copies]) => ({ listingId, variantId: variantId || null, copies })) }),
  });
  const { labels, problems } = await resolveLabels(account._id, req);
  // The products changed in the 10 minutes since the link was made.
  if (problems.length || !labels.length) throw fail(409, 'LABELS_CHANGED', 'Some products changed. Open Print labels in the app again.');
  return { pdf: await render(labels, req), name: `labels-${new Date().toISOString().slice(0, 10)}.pdf` };
}

// ── drawing ─────────────────────────────────────────────────────────────────
const rupees = (paise) => {
  const r = paise / 100;
  return r.toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(r) ? 0 : 2, maximumFractionDigits: 2 });
};

function drawLabel(doc, label, f, x0, y0) {
  const { FONT, FONT_BOLD, CURRENCY } = pdfFonts;
  const pad = f.pad * PT;
  const x = x0 + pad;
  const w = (f.w - 2 * f.pad) * PT;
  let y = y0 + pad;
  const bottom = y0 + f.h * PT - pad;
  const lineH = f.size * 1.2;

  // Name (and variant), clipped with "…" to the lines it is allowed.
  // On one-line labels the variant goes first, so "18 in" survives the "…".
  let name = label.name;
  if (label.variantName) name = f.nameLines === 1 ? `${label.variantName} · ${label.name}` : `${label.name} · ${label.variantName}`;
  doc.font(FONT_BOLD).fontSize(f.size).fillColor('#000');
  doc.text(name, x, y, { width: w, height: lineH * f.nameLines, ellipsis: true, lineGap: 0 });
  y += lineH * f.nameLines + 0.6 * PT;

  // Bottom up: MRP line, then the human-readable code, then the bars fill the rest.
  const small = Math.max(f.size - 1, 5);
  let bot = bottom;
  if (label.mrpPaise) {
    bot -= small * 1.2;
    doc.font(FONT_BOLD).fontSize(small).text(`MRP ${CURRENCY}${rupees(label.mrpPaise)} (incl. of all taxes)`, x, bot, { width: w, align: 'center', height: small * 1.2, ellipsis: true });
  }
  bot -= small * 1.2;
  doc.font(FONT).fontSize(small).text(label.code, x, bot, { width: w, align: 'center', height: small * 1.2, ellipsis: true, characterSpacing: 0.3 });

  const barH = bot - y - 0.4 * PT;
  const bars = widths(label.code);
  const modules = moduleCount(label.code);
  const unit = Math.min(w / modules, 0.5 * PT); // never wider than 0.5 mm a module
  let bx = x + (w - unit * modules) / 2 + QUIET_MODULES * unit;
  if (barH > 2 * PT) {
    bars.forEach((n, k) => {
      if (k % 2 === 0) doc.rect(bx, y, n * unit, barH).fill('#000');
      bx += n * unit;
    });
  }
}

/** A QR as horizontal runs of dark modules: { size, runs: [[x, y, length], …] }. */
export function qrRuns(text) {
  const { size, data } = QRCode.create(text, { errorCorrectionLevel: 'M' }).modules;
  const runs = [];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (!data[y * size + x]) continue;
      const from = x;
      while (x < size && data[y * size + x]) x += 1;
      runs.push([from, y, x - from]);
    }
  }
  return { size, runs };
}
const QR_QUIET = 4; // blank modules a scanner needs around a QR

/** QR on the left, name + code (+ MRP) on the right. */
function drawQrLabel(doc, label, qr, f, x0, y0) {
  const { FONT, FONT_BOLD, CURRENCY } = pdfFonts;
  const pad = f.pad * PT;
  const side = Math.min(f.h, f.w / 2) * PT; // the quiet zone may use the label's own margin
  const unit = side / (qr.size + 2 * QR_QUIET);
  const qx = x0 + QR_QUIET * unit;
  const qy = y0 + (f.h * PT - side) / 2 + QR_QUIET * unit;
  for (const [x, y, n] of qr.runs) doc.rect(qx + x * unit, qy + y * unit, n * unit, unit);
  doc.fill('#000');

  const x = x0 + side;
  const w = f.w * PT - side - pad;
  const top = y0 + pad;
  const bottom = y0 + f.h * PT - pad;
  const small = Math.max(f.size - 1, 5);
  const line = small * 1.2;
  let bot = bottom;
  if (label.mrpPaise) {
    bot -= 2 * line;
    doc.font(FONT_BOLD).fontSize(small).fillColor('#000').text(`MRP ${CURRENCY}${rupees(label.mrpPaise)}\n(incl. of all taxes)`, x, bot, { width: w, height: 2 * line, ellipsis: true });
  }
  // The code in full, on as many lines as it needs (it is typed in when a label is damaged).
  doc.font(FONT).fontSize(small);
  const codeH = Math.min(doc.heightOfString(label.code, { width: w }), 4 * line);
  bot -= codeH + 0.4 * PT;
  doc.fillColor('#000').text(label.code, x, bot, { width: w, height: codeH });
  const nameH = bot - top - 0.6 * PT;
  if (nameH >= f.size * 1.2) {
    const name = label.variantName ? `${label.variantName} · ${label.name}` : label.name;
    doc.font(FONT_BOLD).fontSize(f.size).text(name, x, top, { width: w, height: Math.floor(nameH / (f.size * 1.2)) * f.size * 1.2, ellipsis: true, lineGap: 0 });
  }
}

/** The PDF bytes. `skip` leaves the first labels of the first sheet blank (a part-used sheet). */
export function render(labels, req) {
  const f = LABEL_FORMATS[req.format];
  const per = perPage(f);
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: [f.page.w * PT, f.page.h * PT], margin: 0, autoFirstPage: false, info: { Title: 'Product labels', Producer: 'Autobacs Partner' } });
    if (pdfFonts.HAS_UNICODE) {
      doc.registerFont('body', pdfFonts.unicodeFonts.regular);
      doc.registerFont('bold', pdfFonts.unicodeFonts.bold);
    }
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    let slot = req.skip;
    doc.addPage();
    for (const label of labels) {
      const qr = req.code === 'qr' ? qrRuns(label.code) : null;
      for (let c = 0; c < label.copies; c += 1) {
        if (slot === per) {
          doc.addPage();
          slot = 0;
        }
        const col = slot % f.cols;
        const row = Math.floor(slot / f.cols);
        const x = (f.left + col * (f.w + f.gapX)) * PT;
        const y = (f.top + row * (f.h + f.gapY)) * PT;
        if (qr) drawQrLabel(doc, label, qr, f, x, y);
        else drawLabel(doc, label, f, x, y);
        slot += 1;
      }
    }
    doc.end();
  });
}
