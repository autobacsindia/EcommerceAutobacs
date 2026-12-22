/** tests/helpers/amountLeak.js: finds a real price in a response, ignores digits inside ids. */
import { amountLeak } from './helpers/amountLeak.js';

const LEAK = amountLeak([600, 550, 8817, 457500], ['pricePaise']);

describe('a planted price is caught', () => {
  it.each([
    '{"price":600}', '{"price":"600"}', '[1,600]', '{"unit":60000}', '{"price":550.5}', '{"unit":55050}', '{"price":8817}', '{"total":881700}',
    '₹8,817', 'only ₹8,817.00 each', '{\\"price\\":8817}', '₹4,57,500', '₹457,500', '{"total":45750000}', '600', 'costs 600.', '{"pricePaise":null}',
    '{"code":"SUPPLIER_ROLE","message":"Not for you. It costs ₹600.","requestId":"51b06378-66f7-452f-bd7a-ca56008d4bab"}',
  ])('%s', (text) => { expect(text).toMatch(LEAK); });
});

describe('chance digits are not', () => {
  it.each([
    // The refusal that failed the backend suite on develop 44a4dd2b: "600" inside the request id.
    '{"success":false,"code":"PASSWORD_CHANGE_REQUIRED","message":"Please set your own password first.","requestId":"51b06378-66f7-452f-bd7a-ca56008d4bab"}',
    '1b9d6bcd-8817-4bed-8b2d-9b1deb4d8817', '{"_id":"67698817aa01bc22de45f600"}', '{"_id":"600a01bc22de45f731000550"}',
    '{"at":"2026-12-23T00:10:12.600Z"}', '{"at":1766600427313}', '{"score":0.600}', '{"n":6000}', '{"n":1600}', 'shop-600x', 'SH-600',
  ])('%s', (text) => { expect(text).not.toMatch(LEAK); });
});

it('refuses amounts too short to search for', () => {
  expect(() => amountLeak([60])).toThrow(/three digits/);
  expect(() => amountLeak([550.5])).toThrow(/three digits/);
});
