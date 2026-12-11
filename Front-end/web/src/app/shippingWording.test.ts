/**
 * Delivery is charged at checkout (itemised fees) or not at all; nothing is ever
 * collected at the door (owner, 2026-12-11). A customer was once told "Free on every
 * order" by the Shipping page when that was not true, so customer-facing wording
 * never promises "free" delivery in general — an order with no fee says
 * "₹0 (no delivery fee)" — and never says "paid on delivery" / "pay the courier".
 *
 * This scans every customer-facing source file for wording that promises free
 * delivery or a shipping charge at checkout. Admin screens are skipped: the
 * coupon type is still named "Free shipping" there. So are the help bot's
 * keyword lists, which match what customers TYPE, not what the site says.
 */
import fs from 'fs';
import path from 'path';

const SRC = path.join(__dirname, '..');
const FORBIDDEN = /free (shipping|delivery)|delivery is free|shipping is free|free on every order|calculated at (checkout|delivery)|shipping at checkout|paid on delivery|pay(s)? (it )?(to )?the courier|to the courier on|cash or gpay/i;

const isCustomerFacing = (file: string) =>
  /\.(tsx?|jsx?)$/.test(file) &&
  !/\.(test|spec)\.[jt]sx?$/.test(file) &&
  !file.split(path.sep).includes('admin') &&
  !file.split(path.sep).includes('__tests__');

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : isCustomerFacing(p) ? [p] : [];
  });

it('no customer-facing page says shipping is free, paid on delivery, or paid to the courier', () => {
  const hits = walk(SRC).flatMap((file) =>
    fs.readFileSync(file, 'utf8').split('\n')
      .map((line, i) => ({ line, at: `${path.relative(SRC, file)}:${i + 1}` }))
      .filter(({ line }) => FORBIDDEN.test(line) && !/keywords:/.test(line))
      .map(({ line, at }) => `${at}  ${line.trim()}`),
  );
  expect(hits).toEqual([]);
});
