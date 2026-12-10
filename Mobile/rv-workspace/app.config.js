/**
 * Wraps app.json. One build-time switch:
 *
 *   WS_ALLOW_HTTP=1  lets the app call a plain http:// server, for a test APK
 *                      that talks to a backend on the office Wi-Fi (eas.json
 *                      profile "lan"). Android blocks http in release builds,
 *                      so without this the app could not reach it. Never set it
 *                      for a build staff use: real builds talk to https only.
 *
 * The `production` profile (the APK staff install from WhatsApp) refuses to
 * build with http allowed or with a non-https API URL, so a test setting can
 * never leak into the real app. The app checks the same at start-up
 * (src/api/client.ts).
 */
const fs = require('fs');
const path = require('path');

module.exports = ({ config }) => {
  const allowHttp = process.env.WS_ALLOW_HTTP === '1';
  const profile = process.env.EAS_BUILD_PROFILE || '';
  const apiUrl = process.env.EXPO_PUBLIC_API_URL || config.extra?.apiUrl || '';

  if (profile === 'production') {
    if (allowHttp) throw new Error('production build: WS_ALLOW_HTTP must not be set (https only)');
    if (!/^https:\/\//.test(apiUrl)) throw new Error(`production build: API URL must be https, got "${apiUrl}"`);
  }

  // Android push (FCM) needs Firebase's google-services.json for package
  // in.autobacs.workspace. Two ways in, neither committed (.gitignore):
  //   - EAS: a "file" environment variable GOOGLE_SERVICES_JSON (EAS gives the
  //     build a path to it) — the normal way for real builds;
  //   - local: drop the file next to app.json.
  // Without it the app still builds and runs; Android phones just get no
  // pushes, and Settings → Notifications says so (src/push/status.ts).
  const fcmFile = process.env.GOOGLE_SERVICES_JSON || path.join(__dirname, 'google-services.json');
  const android = fs.existsSync(fcmFile) ? { ...config.android, googleServicesFile: fcmFile } : config.android;
  // Let the app see (and open) RV Chats on Android 11+ (src/lib/chatLink.ts).
  const plugins = [...(config.plugins ?? []), ['./plugins/withPackageQueries', ['in.autobacs.rvchats']]];
  const out = { ...config, android, plugins, extra: { ...config.extra, allowHttp } };
  if (!allowHttp) return out;
  return {
    ...out,
    plugins: [...out.plugins, ['expo-build-properties', { android: { usesCleartextTraffic: true } }]],
  };
};
