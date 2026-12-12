/**
 * A streaming .xlsx writer: rows go out as they are produced, so a year of orders
 * never sits in memory as one workbook.
 *
 * Why not write-excel-file (used by the product export)? It needs every row up
 * front and returns one Buffer — fine for a catalogue, not for an order report
 * whose size grows with the business. This writes the same file format by hand
 * on top of fflate's streaming zip (fflate is already in the tree as
 * write-excel-file's own dependency): an .xlsx is a zip of a few XML parts, and
 * the only large part — each sheet's rows — is deflated chunk by chunk.
 *
 * Sheets are written one after another (a zip entry must finish before the next
 * starts), so a caller with two sheets makes two passes over its data.
 *
 * Text cells are inline strings (`t="inlineStr"`): stored as text, never
 * evaluated as a formula, so `=cmd|...` in a customer name stays harmless. Dates
 * are real Excel dates in IST wall-clock time; money uses the #,##0.00 format.
 */

import { Zip, ZipDeflate, strToU8 } from 'fflate';
import { excelSerialIST, money } from './spreadsheetCells.js';

const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

// Style indexes into cellXfs below.
const STYLE = Object.freeze({ plain: 0, date: 1, money: 2, header: 3 });

const STYLES_XML = `${XML_HEAD}<styleSheet xmlns="${NS}">`
  + '<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy-mm-dd hh:mm"/></numFmts>'
  + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
  + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
  + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="4">'
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
  + '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
  + '<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
  + '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
  + '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

// Characters XML 1.0 forbids outright (a stray control char from a pasted note
// would otherwise make Excel call the whole file corrupt).
// eslint-disable-next-line no-control-regex
const INVALID_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;
const MAX_CELL_CHARS = 32767; // Excel's own limit per cell

export function escapeXml(value) {
  return String(value ?? '')
    .replace(INVALID_XML, '')
    .slice(0, MAX_CELL_CHARS)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 0 → A, 25 → Z, 26 → AA. */
export function columnLetter(index) {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

const textCell = (ref, value, style = STYLE.plain) => {
  const s = escapeXml(value);
  if (!s) return '';
  return `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ''}><is><t xml:space="preserve">${s}</t></is></c>`;
};

function cell(ref, type, value) {
  if (type === 'date') {
    const serial = excelSerialIST(value);
    return serial == null ? '' : `<c r="${ref}" s="${STYLE.date}"><v>${serial}</v></c>`;
  }
  if (type === 'money') {
    const m = money(value);
    return m == null ? '' : `<c r="${ref}" s="${STYLE.money}"><v>${m}</v></c>`;
  }
  if (type === 'int') {
    const n = Number(value);
    return value == null || value === '' || !Number.isFinite(n) ? '' : `<c r="${ref}"><v>${Math.trunc(n)}</v></c>`;
  }
  return textCell(ref, value);
}

/**
 * @param {(chunk: Uint8Array) => void} onChunk  bytes for the client, in order
 * @param {string[]} sheetNames                  every sheet, in the order they will be written
 * @returns writer with startSheet / addRow / endSheet / finish; `done` settles when the zip is complete
 */
export function createXlsxStream(onChunk, sheetNames) {
  let resolveDone;
  let rejectDone;
  const done = new Promise((resolve, reject) => { resolveDone = resolve; rejectDone = reject; });
  const zip = new Zip((err, chunk, final) => {
    if (err) { rejectDone(err); return; }
    if (chunk?.length) onChunk(chunk);
    if (final) resolveDone();
  });

  const addFile = (name, xml) => {
    const f = new ZipDeflate(name, { level: 6 });
    zip.add(f);
    f.push(strToU8(xml), true);
  };

  addFile('[Content_Types].xml', `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
    + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
    + sheetNames.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')
    + '</Types>');
  addFile('_rels/.rels', `${XML_HEAD}<Relationships xmlns="${PKG_REL_NS}">`
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
    + '</Relationships>');
  addFile('xl/workbook.xml', `${XML_HEAD}<workbook xmlns="${NS}" xmlns:r="${REL_NS}"><sheets>`
    + sheetNames.map((name, i) => `<sheet name="${escapeXml(name).slice(0, 31)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')
    + '</sheets></workbook>');
  addFile('xl/_rels/workbook.xml.rels', `${XML_HEAD}<Relationships xmlns="${PKG_REL_NS}">`
    + sheetNames.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL_NS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
    + `<Relationship Id="rId${sheetNames.length + 1}" Type="${REL_NS}/styles" Target="styles.xml"/>`
    + '</Relationships>');
  addFile('xl/styles.xml', STYLES_XML);

  let sheetIndex = 0;
  let current = null; // { file, columns, rowNo, pending }

  const flush = (final = false) => {
    if (!current) return;
    current.file.push(strToU8(current.pending), final);
    current.pending = '';
  };

  return {
    done,
    /** Begin the next sheet with its header row. */
    startSheet(columns) {
      if (current) throw new Error('xlsx: endSheet() before starting another sheet');
      if (sheetIndex >= sheetNames.length) throw new Error('xlsx: more sheets than declared');
      sheetIndex += 1;
      const file = new ZipDeflate(`xl/worksheets/sheet${sheetIndex}.xml`, { level: 6 });
      zip.add(file);
      const cols = columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width || 14}" customWidth="1"/>`).join('');
      const header = columns.map((c, i) => textCell(`${columnLetter(i)}1`, c.header, STYLE.header)).join('');
      current = {
        file,
        columns,
        rowNo: 1,
        pending: `${XML_HEAD}<worksheet xmlns="${NS}" xmlns:r="${REL_NS}">`
          + '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
          + `<cols>${cols}</cols><sheetData><row r="1">${header}</row>`,
      };
    },
    /** One data row; buffered briefly and deflated in ~64 KB slices. */
    addRow(row) {
      if (!current) throw new Error('xlsx: startSheet() first');
      current.rowNo += 1;
      const r = current.rowNo;
      const cells = current.columns.map((c, i) => cell(`${columnLetter(i)}${r}`, c.type, c.get(row))).join('');
      current.pending += `<row r="${r}">${cells}</row>`;
      if (current.pending.length > 64 * 1024) flush();
    },
    endSheet() {
      if (!current) return;
      current.pending += '</sheetData></worksheet>';
      flush(true);
      current = null;
    },
    finish() {
      if (current) this.endSheet();
      zip.end();
      return done;
    },
    abort() {
      try { zip.terminate(); } catch { /* already finished */ }
    },
  };
}
