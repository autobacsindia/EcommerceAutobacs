/**
 * Instagram "comment a keyword → automatic DM + sales lead" (owner, 2026-12-18).
 *
 * Everything is read per call from env, so a Railway variable change plus a restart
 * switches it — no redeploy. OFF unless INSTAGRAM_AUTODM_ENABLED is exactly "on".
 * Owner-side setup: docs/instagram-autodm-setup.md.
 *
 *   INSTAGRAM_AUTODM_ENABLED   "on" to send DMs and create leads. Anything else: the
 *                              webhook still verifies and answers 200, and does nothing.
 *   INSTAGRAM_APP_SECRET       the Meta app's secret — checks X-Hub-Signature-256.
 *   INSTAGRAM_VERIFY_TOKEN     any long random string, typed into Meta's webhook form.
 *   INSTAGRAM_USER_ID          our Instagram professional account id (comments from it
 *                              are our own and never answered).
 *   INSTAGRAM_ACCESS_TOKEN     system-user access token from Meta's "Unified login" setup.
 *   INSTAGRAM_GRAPH_HOST       optional; default graph.facebook.com (Unified login). Only an
 *                              app made for the older "Instagram login" needs graph.instagram.com.
 *   INSTAGRAM_GRAPH_VERSION    optional; default v27.0. Not shared with the Conversions API.
 *
 * Fixed templates only — nothing an AI wrote ever goes to a customer here
 * (WhatsApp AI is off by owner choice, the same rule applies).
 */

export const DEFAULT_GRAPH_VERSION = 'v27.0';
export const DEFAULT_GRAPH_HOST = 'graph.facebook.com';

/** Meta allows one private reply per comment, within 7 days of the comment. */
export const PRIVATE_REPLY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** Instagram text messages are capped at 1000 characters. */
export const DM_MAX_CHARS = 1000;
export const RULE_NAME_MAX = 80;
export const KEYWORD_MAX = 40;
export const KEYWORDS_PER_RULE_MAX = 10;
export const MEDIA_IDS_PER_RULE_MAX = 50;
export const LINK_MAX = 500;
export const COMMENT_TEXT_KEEP = 300;
export const LOG_PAGE_SIZE = 30;
export const RULES_MAX = 100;

/** Queue job: one comment. Job id = comment id, so a duplicate webhook queues once. */
export const COMMENT_JOB = 'instagram-comment-dm';
export const JOB_ATTEMPTS = 4;
export const JOB_BACKOFF_MS = 30_000;
/**
 * Every Instagram job shares the notifications queue with order emails and WhatsApp
 * updates. BullMQ runs jobs WITHOUT a priority first, then prioritised ones (lower number
 * first), so any value above 0 puts Instagram behind all of them: a reel that brings
 * hundreds of messages cannot hold up an order confirmation. Kept on delays and retries.
 */
export const INSTAGRAM_JOB_PRIORITY = 10;

/** Log rows are a send history, not a business record: kept one year. */
export const REPLY_LOG_TTL_SECONDS = 365 * 24 * 60 * 60;

export function instagramConfig(env = process.env) {
  const str = (k) => String(env[k] || '').trim();
  const version = str('INSTAGRAM_GRAPH_VERSION') || DEFAULT_GRAPH_VERSION;
  return {
    enabled: str('INSTAGRAM_AUTODM_ENABLED').toLowerCase() === 'on',
    appSecret: str('INSTAGRAM_APP_SECRET'),
    verifyToken: str('INSTAGRAM_VERIFY_TOKEN'),
    igUserId: str('INSTAGRAM_USER_ID'),
    accessToken: str('INSTAGRAM_ACCESS_TOKEN'),
    graphHost: str('INSTAGRAM_GRAPH_HOST') || DEFAULT_GRAPH_HOST,
    graphVersion: /^v\d+\.\d+$/.test(version) ? version : DEFAULT_GRAPH_VERSION,
  };
}

/** What the staff screen shows: which settings exist. Never the values. */
export function configStatus(env = process.env) {
  const c = instagramConfig(env);
  return {
    enabled: c.enabled,
    hasAppSecret: !!c.appSecret,
    hasVerifyToken: !!c.verifyToken,
    hasUserId: !!c.igUserId,
    hasAccessToken: !!c.accessToken,
    ready: c.enabled && !!(c.appSecret && c.verifyToken && c.igUserId && c.accessToken),
  };
}
