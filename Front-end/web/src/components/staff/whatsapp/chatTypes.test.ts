/**
 * The chat list must never make a draft look like something the customer received.
 */
import {
  MODE_TEXT, previewText, messageBody, isNearBottom, senderLabel, isAiMessage, isNoAnswerType, fillTemplate, newSendKey, leadHref, firstReplyLine, aiTimingLine, mmss, type ChatRow,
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
    expect(previewText(row({ dir: 'in', state: 'pending', text: '', type: 'image' }))).toBe('Photo');
    expect(previewText(row({ dir: 'in', state: 'pending', text: '', type: 'audio' }))).toBe('Voice note');
    expect(previewText(row({ dir: 'in', state: 'pending', text: '', type: 'something_new' }))).toBe('Photo, voice note or file');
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

describe('aiTimingLine (the AI salesman waits for the team)', () => {
  const NOW = Date.parse('2026-12-07T06:00:00Z');
  const fmt = (iso: string) => iso.slice(11, 16);

  it('counts down to the AI reply unless someone answers', () => {
    const ai = { replyAt: '2026-12-07T06:02:41Z', why: 'wait' as const, pauseEndsAt: null };
    expect(aiTimingLine(ai, 'Rexa', NOW, fmt)).toBe('Rexa will reply in 2:41 unless you answer.');
  });

  it('says it is waiting longer when a salesperson was on the chat', () => {
    const ai = { replyAt: '2026-12-07T06:10:00Z', why: 'grace' as const, pauseEndsAt: null };
    expect(aiTimingLine(ai, 'Rexa', NOW, fmt)).toMatch(/^Rexa will reply in 10:00 unless you answer\. You were on this chat/);
  });

  it('time is up: it is answering now', () => {
    const ai = { replyAt: '2026-12-07T05:59:59Z', why: 'wait' as const, pauseEndsAt: null };
    expect(aiTimingLine(ai, 'Rexa', NOW, fmt)).toBe('Rexa is answering now, because nobody from the team replied.');
  });

  it('a paused chat says when it goes back to the AI; nothing to say → null', () => {
    expect(aiTimingLine({ replyAt: null, why: null, pauseEndsAt: '2026-12-07T08:00:00Z' }, 'Rexa', NOW, fmt))
      .toBe('You are handling this chat. It goes back to Rexa at 08:00 if nobody from the team writes before then.');
    expect(aiTimingLine({ replyAt: null, why: null, pauseEndsAt: null }, 'Rexa', NOW, fmt)).toBeNull();
    expect(aiTimingLine(null, 'Rexa', NOW, fmt)).toBeNull();
  });

  it('mmss never goes negative', () => {
    expect(mmss(-5000)).toBe('0:00');
    expect(mmss(61_000)).toBe('1:01');
  });
});

describe('reactions and scrolling', () => {
  it('a reaction reads as "Reacted 👍", in the list and in the bubble, never as a file', () => {
    expect(previewText(row({ dir: 'in', state: 'skipped', text: '👍', type: 'reaction' }))).toBe('Reacted 👍');
    expect(messageBody({ text: '❤️', type: 'reaction', media: undefined })).toBe('Reacted ❤️');
    expect(messageBody({ text: '', type: 'reaction', media: undefined })).toBe('Reacted');
    expect(messageBody({ text: '', type: 'image', media: undefined })).toBe('Photo (open the Waplify inbox to see it)');
    expect(messageBody({ text: 'hi 😀', type: 'text', media: undefined })).toBe('hi 😀');
  });

  it('near the bottom = within 120 px of the newest message', () => {
    expect(isNearBottom({ scrollHeight: 1000, scrollTop: 600, clientHeight: 400 })).toBe(true);
    expect(isNearBottom({ scrollHeight: 1000, scrollTop: 500, clientHeight: 400 })).toBe(true);
    expect(isNearBottom({ scrollHeight: 1000, scrollTop: 300, clientHeight: 400 })).toBe(false);
  });
});

describe('locations, contacts, buttons, STOP / START and Waplify (owner 2026-12-17)', () => {
  it('a location, contact card or button tap is named, never "Photo or file"', () => {
    expect(previewText(row({ dir: 'in', state: 'pending', text: '', type: 'location' }))).toBe('Shared a location');
    expect(previewText(row({ dir: 'in', state: 'pending', text: '', type: 'contacts' }))).toBe('Shared a contact');
    expect(previewText(row({ dir: 'in', state: 'pending', text: '', type: 'interactive' }))).toBe('Tapped a button');
    expect(messageBody({ text: '📍 Shared a location: Kochi\nhttps://maps.google.com/?q=9.9,76.2', type: 'location', media: undefined })).toMatch(/Kochi/);
  });

  it('a STOP / START is shown with what it changed, and never asks for a reply', () => {
    expect(messageBody({ text: 'STOP', type: 'opt_out', media: undefined })).toMatch(/now off/);
    expect(messageBody({ text: 'START', type: 'opt_in', media: undefined })).toMatch(/on again/);
    expect(previewText(row({ dir: 'in', state: 'skipped', text: 'STOP', type: 'opt_out' }))).toBe('Replied STOP (messages off)');
    expect(isNoAnswerType('opt_out')).toBe(true);
    expect(isNoAnswerType('reaction')).toBe(true);
    expect(isNoAnswerType('text')).toBe(false);
  });

  it("Waplify's own reply is labelled Waplify, not AI; a team inbox reply keeps the team name", () => {
    const base = { id: '1', dir: 'out' as const, text: '[x]', type: 'text', state: 'sent' as const, note: null, tools: [], at: '2026-12-17T06:00:00Z' };
    const waplify = { ...base, by: 'system' as const, staffName: 'Waplify' };
    expect(senderLabel(waplify, 'Rexa')).toBe('Waplify');
    expect(isAiMessage(waplify)).toBe(false);
    expect(isAiMessage({ ...base, by: 'system' as const })).toBe(true);
    expect(senderLabel({ ...base, by: 'staff' as const, staffName: 'Anu' }, 'Rexa')).toBe('Anu');
  });
});
