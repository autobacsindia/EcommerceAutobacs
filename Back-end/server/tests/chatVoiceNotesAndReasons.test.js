/**
 * RV Chats voice messages and "why am I notified" — the pure parts.
 *
 *   - An .m4a voice message (AAC in an ISO `ftyp` box) is accepted; a photo or
 *     a renamed file claiming to be audio is refused by its BYTES.
 *   - notifyReason: mention (named / team / @all) beats reply beats message.
 *   - wantsNotification: "@mentions only" lets mentions AND replies to you
 *     through; "off" lets nothing through.
 *   - attachmentLine: what a word-less message says in a notification.
 */
import { assertRealFiles, attachmentType } from '../services/chatAttachmentService.js';
import { attachmentLine, notifyReason, wantsNotification } from '../services/chatService.js';

const ftyp = (brand) => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from(`ftyp${brand}`, 'latin1'), Buffer.alloc(16)]);
const file = (mimetype, buffer, originalname = 'voice.m4a') => ({ mimetype, buffer, originalname, size: buffer.length });

describe('voice message files', () => {
  test.each(['audio/mp4', 'audio/m4a', 'audio/x-m4a'])('%s with an m4a/mp4 brand is accepted as a file', (mime) => {
    expect(attachmentType(mime)).toEqual(expect.objectContaining({ kind: 'file', ext: 'm4a' }));
    expect(() => assertRealFiles([file(mime, ftyp('M4A '))])).not.toThrow();
    expect(() => assertRealFiles([file(mime, ftyp('isom'))])).not.toThrow(); // Android MediaRecorder
  });

  test('a photo (HEIC brand) or random bytes labelled as audio are refused', () => {
    expect(() => assertRealFiles([file('audio/mp4', ftyp('heic'))])).toThrow(/does not look like a real M4A/);
    expect(() => assertRealFiles([file('audio/mp4', Buffer.from('MZ-not-audio-at-all-0000'))])).toThrow();
  });

  test('ADTS .aac is checked by its sync word', () => {
    expect(() => assertRealFiles([file('audio/aac', Buffer.from([0xff, 0xf1, 0x50, 0x80]), 'v.aac')])).not.toThrow();
    expect(() => assertRealFiles([file('audio/aac', Buffer.from([0x00, 0x01, 0x02]), 'v.aac')])).toThrow();
  });
});

describe('notifyReason / wantsNotification', () => {
  const pavan = { _id: 'u-pavan', role: 'staff', staff: { team: 'procurement' } };

  test('mention beats reply beats message', () => {
    expect(notifyReason(pavan, { mentions: ['u-pavan'], replyTo: ['u-pavan'] })).toBe('mention');
    expect(notifyReason(pavan, { mentionTeams: ['procurement'] })).toBe('mention');
    expect(notifyReason(pavan, { mentionAll: true })).toBe('mention');
    expect(notifyReason(pavan, { replyTo: ['u-pavan'] })).toBe('reply');
    expect(notifyReason(pavan, { mentions: ['u-other'], replyTo: ['u-other'] })).toBe('message');
  });

  test('"@mentions only" passes mentions and replies; "off" passes nothing; "all" passes everything', () => {
    expect(wantsNotification('mentions', pavan, {})).toBe(false);
    expect(wantsNotification('mentions', pavan, { replyTo: ['u-pavan'] })).toBe(true);
    expect(wantsNotification('mentions', pavan, { mentions: ['u-pavan'] })).toBe(true);
    expect(wantsNotification('off', pavan, { mentions: ['u-pavan'], replyTo: ['u-pavan'] })).toBe(false);
    expect(wantsNotification('all', pavan, {})).toBe(true);
  });
});

describe('attachmentLine', () => {
  test('names what was sent', () => {
    expect(attachmentLine([])).toBe('');
    expect(attachmentLine([{ kind: 'file', mime: 'audio/mp4' }])).toBe('🎤 Voice message');
    expect(attachmentLine([{ kind: 'image', mime: 'image/jpeg' }])).toBe('📷 Photo');
    expect(attachmentLine([{ kind: 'image' }, { kind: 'image' }])).toBe('📷 2 photos');
    expect(attachmentLine([{ kind: 'video', mime: 'video/mp4' }])).toBe('🎥 Video');
    expect(attachmentLine([{ kind: 'file', mime: 'application/pdf' }])).toBe('📎 Shared a file');
  });
});
