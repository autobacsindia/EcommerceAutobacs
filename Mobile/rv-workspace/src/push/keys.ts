/** React Query keys for the notification centre and its badge. */
export const NOTICES_KEY = ['notices'] as const;
export const UNREAD_KEY = ['notices', 'unread'] as const;
export const NOTIFY_SETTINGS_KEY = ['notify-settings'] as const;

/** The server stops counting here (services/workspacePush UNREAD_CAP): 100 means "100 or more". */
const UNREAD_CAP = 100;
export const unreadLabel = (n: number): string => (n >= UNREAD_CAP ? `${UNREAD_CAP - 1}+` : String(n));
