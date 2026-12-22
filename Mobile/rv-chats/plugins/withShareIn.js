/**
 * Two small gaps in expo-sharing's "receive a share" on Android, closed in
 * MainActivity before expo-sharing sees the intent:
 *
 *   1. Reopened from the recent-apps list after Android closed the app, the
 *      phone hands over the ORIGINAL share again. Without this the app would
 *      ask "Send to…" for a photo sent yesterday.
 *   2. A shared .txt file arrives as type text/plain, which expo-sharing takes
 *      for words and finds none. Marked as a file, it is read like any other
 *      (its real type still comes from the app that owns it).
 *
 * The share menu entry itself comes from the expo-sharing plugin (app.json).
 */
const { withMainActivity } = require('expo/config-plugins');

const MARK = '// RV Chats share-in';

const CODE = `
  ${MARK} (plugins/withShareIn.js)
  private fun tidyShare(from: Intent): Intent {
    if (from.action != Intent.ACTION_SEND && from.action != Intent.ACTION_SEND_MULTIPLE) return from
    if ((from.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return Intent(Intent.ACTION_MAIN)
    if (from.type == "text/plain" && from.hasExtra(Intent.EXTRA_STREAM) && !from.hasExtra(Intent.EXTRA_TEXT)) {
      from.setType("application/octet-stream")
    }
    return from
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(tidyShare(intent))
  }
`;

/** Adds the code to a Kotlin MainActivity. Pure; safe to run twice; throws rather than build an app without it. */
function addShareIn(src) {
  if (src.includes(MARK)) return src;
  const anchors = { package: /^package .*$/m, cls: /class MainActivity\s*:\s*ReactActivity\(\)\s*\{/, create: /^([ \t]*)super\.onCreate\(/m };
  for (const [name, re] of Object.entries(anchors)) if (!re.test(src)) throw new Error(`withShareIn: MainActivity has changed (${name} not found)`);
  if (/fun onNewIntent\(/.test(src)) throw new Error('withShareIn: MainActivity already overrides onNewIntent');
  let out = src;
  if (!/^import android\.content\.Intent$/m.test(out)) out = out.replace(anchors.package, (m) => `${m}\n\nimport android.content.Intent`);
  out = out.replace(anchors.create, (m, pad) => `${pad}setIntent(tidyShare(intent))\n${m}`);
  return out.replace(anchors.cls, (m) => `${m}${CODE}`);
}

const withShareIn = (config) =>
  withMainActivity(config, (c) => {
    if (c.modResults.language !== 'kt') throw new Error('withShareIn: expected a Kotlin MainActivity');
    c.modResults.contents = addShareIn(c.modResults.contents);
    return c;
  });

module.exports = withShareIn;
module.exports.addShareIn = addShareIn;
