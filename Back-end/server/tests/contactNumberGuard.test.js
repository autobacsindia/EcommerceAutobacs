/**
 * Customers reach us on ONE number: the round-robin line in config/company.js
 * (overridable per environment with COMPANY_PHONE). This guard fails if a
 * retired customer number reappears anywhere in backend source — email/SMS/
 * WhatsApp text, PDFs, AI prompts, config — or in tests/fixtures.
 */
import { jest, describe, it, expect, afterEach } from '@jest/globals';
import { readdirSync, readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const SELF = fileURLToPath(import.meta.url);
const ROOT = path.join(path.dirname(SELF), '..');
// These two must name the retired numbers: this guard, and the DB script that swaps them.
const ALLOWED = new Set([SELF, path.join(ROOT, 'scripts', 'replace-support-phone.js')]);
const SKIP_DIRS = new Set(['node_modules', 'coverage', 'uploads', 'logs', '.git']);

/** Numbers customers must no longer see. Add to this list when the line changes again. */
const RETIRED = ['9895257905', '9895502139'];

/** The 10 digits with any spaces or dashes between them. */
const loose = (digits) => new RegExp(digits.split('').join('[\\s-]*'));

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return SKIP_DIRS.has(e.name) ? [] : sourceFiles(path.join(dir, e.name));
    return /\.(m?js|json|html|hbs|ejs|md|txt)$/.test(e.name) && e.name !== 'package-lock.json'
      ? [path.join(dir, e.name)]
      : [];
  });
}

describe('customer phone number', () => {
  const saved = process.env.COMPANY_PHONE;
  afterEach(() => {
    if (saved === undefined) delete process.env.COMPANY_PHONE;
    else process.env.COMPANY_PHONE = saved;
    jest.resetModules();
  });

  it('defaults to the round-robin line when COMPANY_PHONE is unset', async () => {
    delete process.env.COMPANY_PHONE;
    jest.resetModules();
    const { companyInfo, SUPPORT_PHONE_DISPLAY } = await import('../config/company.js');
    expect(SUPPORT_PHONE_DISPLAY).toBe('+91 98954 13505');
    expect(companyInfo.phone).toBe('+91 98954 13505');
  });

  it('still lets COMPANY_PHONE override it per environment', async () => {
    process.env.COMPANY_PHONE = '+91 90000 00000';
    jest.resetModules();
    const { companyInfo } = await import('../config/company.js');
    expect(companyInfo.phone).toBe('+91 90000 00000');
  });

  const files = sourceFiles(ROOT).filter((f) => !ALLOWED.has(f));
  it.each(RETIRED)('retired number %s appears nowhere in backend source', (digits) => {
    const re = loose(digits);
    const hits = files.filter((f) => re.test(readFileSync(f, 'utf8'))).map((f) => path.relative(ROOT, f));
    expect(hits).toEqual([]);
  });
});
