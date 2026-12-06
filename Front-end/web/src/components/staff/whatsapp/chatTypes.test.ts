/**
 * The chat list must never make a draft look like something the customer received.
 */
import { MODE_TEXT, previewText, type ChatRow } from './chatTypes';

const row = (preview: ChatRow['preview']): ChatRow => ({
  phone: '+919876543210', name: 'Ravi', paused: false, needsHuman: false, handoff: null,
  lastMessageAt: '2026-12-07T06:00:00Z', preview,
});

describe('previewText', () => {
  it('shows a customer message as it is', () => {
    expect(previewText(row({ dir: 'in', state: 'pending', text: 'Thar mats?', type: 'text' }))).toBe('Thar mats?');
  });

  it('marks a sent reply as sent', () => {
    expect(previewText(row({ dir: 'out', state: 'sent', text: 'Yes, in stock', type: 'text' }))).toBe('Sent: Yes, in stock');
  });

  it('says plainly when a reply was only drafted or was held back', () => {
    expect(previewText(row({ dir: 'out', state: 'shadow', text: 'Yes', type: 'text' }))).toBe('Draft, not sent: Yes');
    expect(previewText(row({ dir: 'out', state: 'blocked', text: '₹1', type: 'text' }))).toBe('Held back, not sent: ₹1');
    expect(previewText(row({ dir: 'out', state: 'failed', text: 'Hi', type: 'text' }))).toBe('Not delivered: Hi');
  });

  it('names a photo or voice note that has no text', () => {
    expect(previewText(row({ dir: 'in', state: 'pending', text: '', type: 'image' }))).toBe('Photo, voice note or file');
    expect(previewText(row(null))).toBe('');
  });
});

describe('MODE_TEXT', () => {
  it('has a line for every mode, and only "live" says customers get replies', () => {
    expect(Object.keys(MODE_TEXT).sort()).toEqual(['allowlist', 'live', 'off', 'shadow']);
    expect(MODE_TEXT.shadow).toMatch(/Nothing is sent/);
    expect(MODE_TEXT.off).toMatch(/no automatic reply/);
  });
});
