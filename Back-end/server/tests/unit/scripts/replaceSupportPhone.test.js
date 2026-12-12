import { describe, it, expect } from '@jest/globals';
import { replaceRetired, findHits, CURRENT } from '../../../scripts/replace-support-phone.js';

const OLD = ['98952', '57905'].join(''); // kept split so the source guard test doesn't flag this file
const OLD2 = ['98955', '02139'].join('');
const spaced = (d) => `${d.slice(0, 5)} ${d.slice(5)}`;

describe('replace-support-phone: replaceRetired', () => {
  it.each([
    [`+91 ${spaced(OLD)}`, '+91 98954 13505'],
    [`tel:+91${OLD}`, 'tel:+919895413505'],
    [`https://wa.me/91${OLD}?text=hi`, 'https://wa.me/919895413505?text=hi'],
    [`Call ${OLD.slice(0, 5)}-${OLD.slice(5)} now`, 'Call 98954-13505 now'],
    [`Call ${spaced(OLD2)}`, 'Call 98954 13505'],
  ])('keeps the format: %s', (input, expected) => {
    expect(replaceRetired(input)).toBe(expected);
  });

  it('leaves other numbers alone, including ones that merely contain the digits', () => {
    for (const s of ['+91 98765 43210', `1${OLD}`, `${OLD}1`, 'order 9895257']) {
      expect(replaceRetired(s)).toBe(s);
    }
  });

  it('replaces every occurrence in one string', () => {
    expect(replaceRetired(`${OLD} or ${OLD2}`)).toBe(`${CURRENT} or ${CURRENT}`);
  });
});

describe('replace-support-phone: findHits', () => {
  it('finds nested strings and array items with dotted paths, skipping _id and dates', () => {
    const doc = {
      _id: OLD,
      title: 'Offer',
      seo: { description: `Call +91 ${spaced(OLD)}` },
      blocks: [{ text: 'nothing' }, { text: `wa.me/91${OLD}` }],
      at: new Date(),
    };
    expect(findHits(doc)).toEqual([
      { path: 'seo.description', before: `Call +91 ${spaced(OLD)}`, after: 'Call +91 98954 13505' },
      { path: 'blocks.1.text', before: `wa.me/91${OLD}`, after: 'wa.me/919895413505' },
    ]);
  });

  it('returns nothing for a clean document', () => {
    expect(findHits({ name: 'Brake pads', phone: '+91 98954 13505' })).toEqual([]);
  });
});
