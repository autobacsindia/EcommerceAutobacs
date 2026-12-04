/**
 * Wraps app.json (copied from the Autobacs Team app). Build-time switches:
 *
 *   RVCHATS_ALLOW_HTTP=1  lets the app call a plain http:// server, for a test
 *                         APK that talks to a backend on the office Wi-Fi.
 *                         Never set it for a build staff use.
 *
 *   GOOGLE_SERVICES_JSON  path to Firebase's google-services.json (Android
 *                         push needs it — FCM). On EAS, upload the file as a
 *                         "file" environment variable with this name; locally,
 *                         drop it at ./google-services.json (git-ignored). It is
 *                         never committed. Without it the build still works and
 *                         the app simply registers no phone for notifications.
 *
 * The `production` profile refuses to build with http allowed or a non-https
 * API URL. The app checks the same at start-up (src/api/client.ts).
 *
 * EAS project: app.json → extra.eas.projectId (already set). Owner set-up for
 * phone notifications: side-session note rv-chats-v2-notifications-setup.md.
 */
const fs = require('fs');
const path = require('path');

/**
 * Adds android.googleServicesFile when a Firebase file is available: the env
 * variable wins, then a local ./google-services.json. Pure apart from `exists`.
 */
function withFirebase(config, env = process.env, exists = fs.existsSync) {
  const fromEnv = env.GOOGLE_SERVICES_JSON;
  const local = './google-services.json';
  const file = fromEnv && exists(fromEnv) ? fromEnv : exists(path.join(__dirname, local)) ? local : null;
  if (!file) return config;
  return { ...config, android: { ...config.android, googleServicesFile: file } };
}

module.exports = ({ config }) => {
  const allowHttp = process.env.RVCHATS_ALLOW_HTTP === '1';
  const profile = process.env.EAS_BUILD_PROFILE || '';
  const apiUrl = process.env.EXPO_PUBLIC_API_URL || config.extra?.apiUrl || '';

  if (profile === 'production') {
    if (allowHttp) throw new Error('production build: RVCHATS_ALLOW_HTTP must not be set (https only)');
    if (!/^https:\/\//.test(apiUrl)) throw new Error(`production build: API URL must be https, got "${apiUrl}"`);
  }

  const out = withFirebase({ ...config, extra: { ...config.extra, allowHttp } });
  if (!allowHttp) return out;
  return {
    ...out,
    plugins: [...(config.plugins ?? []), ['expo-build-properties', { android: { usesCleartextTraffic: true } }]],
  };
};
module.exports.withFirebase = withFirebase;
