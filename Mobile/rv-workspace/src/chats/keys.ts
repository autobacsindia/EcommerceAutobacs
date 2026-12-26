/** React Query keys for WhatsApp chats and the sales inbox. */
export const WA_KEY = ['whatsapp-chats'] as const;
export const WA_LISTS_KEY = [...WA_KEY, 'list'] as const;
export const WA_SUMMARY_KEY = [...WA_KEY, 'summary'] as const;
export const WA_TEMPLATES_KEY = [...WA_KEY, 'templates'] as const;
export const WA_PEOPLE_KEY = [...WA_KEY, 'people'] as const;
export const waChatKey = (phone: string) => [...WA_KEY, 'chat', phone] as const;
export const DM_SUMMARY_KEY = ['instagram-chats', 'summary'] as const;
export const DM_PEOPLE_KEY = ['instagram-chats', 'people'] as const;
export const dmKey = (id: string) => ['instagram-chats', 'chat', id] as const;
export const SALES_INBOX_KEY = ['sales-inbox'] as const;

/**
 * How often an open screen checks for new messages. RV web gets them live over
 * its event stream and polls every 60 s as a backup; the phone has no stream, so
 * it polls, and only while the screen is in front (useScreenFocused).
 */
export const CHAT_POLL_MS = 10_000;
export const CHAT_LIST_POLL_MS = 30_000;
export const SUMMARY_POLL_MS = 60_000;
