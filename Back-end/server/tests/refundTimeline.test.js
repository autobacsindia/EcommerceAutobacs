import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Refunds take 5–9 business days, everywhere (owner, 2026-12-30). Pages and emails used to
 * say 3–5, 5–7 and 7–10. This reads the source for any other range of days next to the
 * word "refund", so a different promise cannot come back unnoticed.
 */
const DAYS = /(\d+)\s*(?:-|–|—|to|&ndash;)\s*(\d+)\**\s*(?:(?:business|working|bank|calendar)\s+)?days?\b/gi;
/** Ranges that sit beside a refund but time something else. */
const NOT_THE_REFUND = /bank returns it|inspecting the items|review it \(target/i;

function wrongRefundTimes(source) {
  const text = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\s+/g, ' ');
  return [...text.matchAll(DAYS)]
    .filter((m) => {
      const around = text.slice(Math.max(0, m.index - 160), m.index + m[0].length + 60);
      return /refund/i.test(around) && !NOT_THE_REFUND.test(around) && !(m[1] === '5' && m[2] === '9');
    })
    .map((m) => m[0]);
}

function sourceFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return sourceFiles(full);
    return /\.(js|ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name) ? [full] : [];
  });
}

describe('refund time', () => {
  it('spots the old wording, and leaves delivery times and bank reversals alone', () => {
    for (const old of ['Refunds take 5–7 business days', 'refund within 3-5 days', 'your refund: 7 to 10 working days']) {
      expect(wrongRefundTimes(old)).toHaveLength(1);
    }
    expect(wrongRefundTimes('Refunds take 5–9 business days')).toEqual([]);
    expect(wrongRefundTimes('General delivery is 7–10 days')).toEqual([]);
  });

  it('is 5–9 business days wherever the server states one', () => {
    const files = ['config', 'controllers', 'routes', 'services', 'utils'].flatMap((d) => sourceFiles(path.join(ROOT, d)));
    expect(files.length).toBeGreaterThan(100);
    const wrong = files.flatMap((f) =>
      wrongRefundTimes(fs.readFileSync(f, 'utf8')).map((t) => `${path.relative(ROOT, f)}: ${t}`));
    expect(wrong).toEqual([]);
  });
});
