/**
 * Barcodes the supplier creates in the app, and what a scan typed in.
 *
 * A created code is an EAN-13 starting with 2: GS1 keeps the 20–29 prefixes for
 * a shop's own in-store codes, so it never clashes with a real product's
 * EAN printed by a brand, and every phone camera and scanner gun reads it.
 * Unique per supplier: the app checks the code is free before offering it, and
 * the server refuses a duplicate on save (BARCODE_TAKEN).
 */

/** The 13th digit of an EAN-13 from its first 12. */
export function ean13Check(first12: string): string {
  if (!/^\d{12}$/.test(first12)) throw new Error('need 12 digits');
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(first12[i]) * (i % 2 ? 3 : 1);
  return String((10 - (sum % 10)) % 10);
}

export const isValidEan13 = (code: string) => /^\d{13}$/.test(code) && ean13Check(code.slice(0, 12)) === code[12];

/** A new in-store EAN-13: "2" + 11 random digits + check digit. `random` is for tests. */
export function newShopBarcode(random: () => number = Math.random): string {
  let body = '2';
  for (let i = 0; i < 11; i++) body += String(Math.floor(random() * 10) % 10);
  return body + ean13Check(body);
}

/**
 * What a camera or a scanner gun gave us → the code to look up. Scanner guns
 * type the code and press Enter; some add a Tab, a prefix space or a GS1 group
 * separator. Drops those and keeps every printable symbol: a SKU can hold . _ /
 * and a serial number (or the QR made from it) any of them.
 */
export const cleanScan = (v: string) => v.replace(/[^\x21-\x7E]/g, '').slice(0, 60);

/** Can this scanned code be a new product's barcode (the server's rule)? */
export const canBeBarcode = (code: string) => /^[A-Za-z0-9-]{4,20}$/.test(code);

// "I use a scanner gun": while on, the code box stays focused so each scan goes
// straight in. Remembered while the app is open (not stored: a phone with no
// gun attached would otherwise open its keyboard over the camera every time).
let gun = false;
export const scannerGun = { get: () => gun, set: (on: boolean) => { gun = on; } };
