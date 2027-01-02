/**
 * "What happened in this chat?" in the staff panel (services/rexa/catchUpService.js).
 *
 * Made only when a person presses the button, and kept on the chat until a new message
 * arrives, so the same chat is not paid for twice. It spends from the chat translator's
 * monthly limit and daily count (config/whatsappTranslate.js): no new budget.
 */

/** Haiku: reading and listing what is written, the same work as the translator. */
export const CATCH_UP_MODEL = 'claude-haiku-5-5';
export const CATCH_UP_MAX_TOKENS = 1500;
/** A person is waiting on the button. */
export const CATCH_UP_TIMEOUT_MS = 25_000;

/** What is kept of each part: a summary that needs scrolling is not a summary. */
export const MAX_ITEMS = 6;
export const MAX_ITEM_CHARS = 240;
