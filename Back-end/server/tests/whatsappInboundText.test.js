import { jest } from '@jest/globals';
import { inboundText } from '../services/rexa/inboundText.js';

beforeEach(() => { jest.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => { console.log.mockRestore(); });

it('plain text is kept as it is', () => {
  expect(inboundText({ content: 'Price of Thar mats?', message_type: 'text' })).toBe('Price of Thar mats?');
});

it('a location, from content or from the message itself', () => {
  expect(inboundText({ message_type: 'location', content: { latitude: 9.93, longitude: 76.26, address: 'MG Road' } }))
    .toBe('📍 Shared a location: MG Road\nhttps://maps.google.com/?q=9.93,76.26');
  expect(inboundText({ message_type: 'location', location: { latitude: '9.93', longitude: '76.26' } }))
    .toBe('📍 Shared a location\nhttps://maps.google.com/?q=9.93,76.26');
  expect(inboundText({ message_type: 'location', content: { latitude: 200, longitude: 1 } })).toBe('');
});

it('a contact card', () => {
  expect(inboundText({
    message_type: 'contacts',
    content: { contacts: [{ name: { formatted_name: 'Suresh' }, phones: [{ phone: '+91 98470 00000' }] }] },
  })).toBe('👤 Shared a contact: Suresh, +91 98470 00000');
});

it('a button or list tap', () => {
  expect(inboundText({ message_type: 'interactive', content: { button_reply: { id: 'b1', title: 'Yes, call me' } } })).toBe('Tapped: Yes, call me');
  expect(inboundText({ message_type: 'button', button: { text: 'Track order' } })).toBe('Tapped: Track order');
  expect(inboundText({ message_type: 'interactive', interactive: { list_reply: { title: 'Seat covers' } } })).toBe('Tapped: Seat covers');
});

it('an unknown shape: empty, and only the field names are logged, never values', () => {
  expect(inboundText({ message_type: 'order', content: { secret: 'customer data' }, message_id: 'w' })).toBe('');
  const line = console.log.mock.calls.at(-1)[0];
  expect(line).toMatch(/type "order".*fields: secret/);
  expect(line).not.toMatch(/customer data/);
});

it('a photo with no caption: empty and not logged (the panel shows the photo)', () => {
  expect(inboundText({ message_type: 'image', media_url: 'https://x.example.com/a.jpg' })).toBe('');
  expect(console.log).not.toHaveBeenCalled();
});
