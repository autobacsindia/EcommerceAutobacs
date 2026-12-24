/** What an automatic Instagram message is stored with; the reply job knows them by it. */
export const GREETING_NOTE = 'Instagram automatic greeting';
export const AUTO_REPLY_NOTE = 'Instagram automatic reply';
export const COMMENT_DM_NOTE = 'Automatic reply to their comment';

const AUTOMATIC = new Set([GREETING_NOTE, AUTO_REPLY_NOTE, COMMENT_DM_NOTE]);
export const isAutomaticNote = (m) => m?.dir === 'out' && m.by === 'system' && AUTOMATIC.has(m.note);
