/**
 * The chat list must never make a draft look like something the customer received.
 */
import {
  MODE_TEXT, previewText, senderLabel, fillTemplate, newSendKey, leadHref, firstReplyLine, type ChatRow,
} from './chatTypes';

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

describe('panel replies', () => {
  const base = { id: '1', dir: 'out' as const, text: 'hi', type: 'text', state: 'sent' as const, note: null, tools: [], at: '2026-12-09T06:00:00Z' };
  it('labels who wrote a message', () => {
    expect(senderLabel({ ...base, by: 'staff', staffName: 'Anu' }, 'Rexa')).toBe('Anu');
    expect(senderLabel({ ...base, by: 'staff' }, 'Rexa')).toBe('Team');
    expect(senderLabel({ ...base, by: 'assistant' }, 'Rexa')).toBe('AI · Rexa');
    expect(senderLabel({ ...base, by: 'system' }, 'Rexa')).toBe('AI · automatic line');
    expect(senderLabel({ ...base, dir: 'in', by: 'customer' }, 'Rexa')).toBe('Customer');
  });
  it('fills a template preview and leaves blanks visible', () => {
    expect(fillTemplate('Hi {{1}}, {{2}} here', ['Ravi', ' '])).toBe('Hi Ravi, {{2}} here');
  });
  it('makes a send key the server accepts', () => {
    const k = newSendKey();
    expect(k).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(newSendKey()).not.toBe(k);
  });
});

describe('leadHref', () => {
  const lead = { id: 'abc123', name: 'Ravi', status: 'new', owner: null };
  it('opens the admin lead page in the admin panel', () => {
    expect(leadHref(lead, '+919876543210', true)).toBe('/admin/leads/abc123');
  });
  it('searches the GTM sheet by number (every status) in the team panel', () => {
    expect(leadHref(lead, '+919876543210', false)).toBe('/team/leads?q=9876543210&status=all');
  });
});

describe('WhatsApp-only leads open on the WhatsApp leads sheet', () => {
  it('adds channel=whatsapp only for a WhatsApp-only lead', () => {
    const base = { id: 'abc123', name: 'Ravi', status: 'new', owner: null };
    expect(leadHref({ ...base, channel: 'whatsapp' }, '+919876543210', false)).toBe('/team/leads?q=9876543210&status=all&channel=whatsapp');
    expect(leadHref({ ...base, channel: 'website' }, '+919876543210', false)).toBe('/team/leads?q=9876543210&status=all');
  });
});

describe('firstReplyLine (Sprocket welcome status)', () => {
  const fmt = (iso: string) => `[${iso}]`;
  it('says what Sprocket will do, did, or why it stayed quiet', () => {
    expect(firstReplyLine(null, 'Sprocket', fmt)).toBeNull();
    expect(firstReplyLine({ state: 'scheduled', dueAt: 'T1', at: null, note: null }, 'Sprocket', fmt))
      .toBe('Sprocket will send one welcome reply at [T1] if nobody from the team answers first.');
    expect(firstReplyLine({ state: 'sent', dueAt: null, at: 'T2', note: null }, 'Sprocket', fmt)).toMatch(/^Sprocket sent the welcome reply at \[T2\]/);
    expect(firstReplyLine({ state: 'skipped', dueAt: null, at: null, note: 'A team member replied first. No automatic reply.' }, 'Sprocket', fmt))
      .toBe('Sprocket stayed quiet: A team member replied first. No automatic reply.');
    expect(firstReplyLine({ state: 'failed', dueAt: null, at: null, note: 'x' }, 'Sprocket', fmt)).toMatch(/Please answer/);
  });
});

describe('AI messages are marked as AI', () => {
  it('marks only what the AI (or its fixed line) wrote', async () => {
    const { isAiMessage, SALESMAN_MODE_TEXT } = await import('./chatTypes');
    expect(isAiMessage({ dir: 'out', by: 'assistant' })).toBe(true);
    expect(isAiMessage({ dir: 'out', by: 'system' })).toBe(true);
    expect(isAiMessage({ dir: 'out', by: 'staff' })).toBe(false);
    expect(isAiMessage({ dir: 'in', by: 'customer' })).toBe(false);
    expect(Object.keys(SALESMAN_MODE_TEXT).sort()).toEqual(['allowlist', 'live', 'off', 'shadow']);
    expect(SALESMAN_MODE_TEXT.shadow).toMatch(/Nothing is sent/);
    expect(SALESMAN_MODE_TEXT.live).toMatch(/\{min\} minutes/);
  });
});
