/**
 * The website shows ONE customer phone number: the round-robin line in
 * src/lib/contactInfo.ts. This guard fails if
 *   - a retired customer number comes back anywhere in src/ (any spacing), or
 *   - the current number is typed by hand outside contactInfo.ts (so the next
 *     change is one edit, not a hunt).
 * Staff / supplier / customer numbers come from data, never from source, so
 * they are not affected.
 */
import fs from 'fs';
import path from 'path';
import { SUPPORT_PHONE_DISPLAY, SUPPORT_PHONE_TEL, whatsappLink } from '@/lib/contactInfo';

const SRC = path.join(__dirname, '..');
const CONTACT_INFO = path.join(SRC, 'lib', 'contactInfo.ts');

/** Numbers customers must no longer see. Add to this list when the line changes again. */
const RETIRED = ['9895257905', '9895502139'];
const CURRENT = '9895413505';

/** Matches the 10 digits with any spaces or dashes between them (98952 57905, 98952-57905…). */
const loose = (digits: string) => new RegExp(digits.split('').join('[\\s-]*'));

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(p);
    return /\.(tsx?|jsx?|json|md|css)$/.test(e.name) ? [p] : [];
  });
}

const isTest = (f: string) => /\.test\.[jt]sx?$/.test(f) || f.includes(`${path.sep}__tests__${path.sep}`);
const files = sourceFiles(SRC).filter((f) => f !== __filename); // this file lists the retired numbers

describe('customer phone number', () => {
  it('uses the round-robin line in every format', () => {
    expect(SUPPORT_PHONE_DISPLAY).toBe('+91 98954 13505');
    expect(SUPPORT_PHONE_TEL).toBe('+919895413505');
    expect(whatsappLink()).toBe('https://wa.me/919895413505');
  });

  it.each(RETIRED)('retired number %s appears nowhere in src/', (digits) => {
    const re = loose(digits);
    const hits = files.filter((f) => re.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(SRC, f));
    expect(hits).toEqual([]);
  });

  it('is typed only in lib/contactInfo.ts (pages import it)', () => {
    const re = loose(CURRENT);
    const hits = files
      .filter((f) => f !== CONTACT_INFO && !isTest(f))
      .filter((f) => re.test(fs.readFileSync(f, 'utf8')))
      .map((f) => path.relative(SRC, f));
    expect(hits).toEqual([]);
  });
});
