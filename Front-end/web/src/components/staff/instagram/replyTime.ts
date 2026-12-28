/**
 * How long the panel can still reply to an Instagram customer. Instagram allows 24 hours
 * from their last message; the server sends the end time, or null when it is over.
 */
const HOUR = 3_600_000;

/** Pure: "5 h left to reply" / "20 min left to reply" / "Reply time over". */
export function replyTimeText(until: string | null, now = Date.now()): string {
  const left = until ? new Date(until).getTime() - now : 0;
  if (!(left > 0)) return 'Reply time over';
  if (left >= HOUR) return `${Math.floor(left / HOUR)} h left to reply`;
  return `${Math.max(1, Math.floor(left / 60_000))} min left to reply`;
}

/** Pure: less than 4 hours left, so it should stand out. */
export const isReplyUrgent = (until: string | null, now = Date.now()): boolean => {
  const left = until ? new Date(until).getTime() - now : 0;
  return left > 0 && left < 4 * HOUR;
};

/** The sales inbox with this customer's chat open. */
export const instagramChatHref = (chatId: string): string => `/team/sales-inbox?tab=instagram&chat=${encodeURIComponent(chatId)}`;
