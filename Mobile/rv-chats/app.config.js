/**
 * Wraps app.json (copied from the Autobacs Team app). One build-time switch:
 *
 *   RVCHATS_ALLOW_HTTP=1  lets the app call a plain http:// server, for a test
 *                         APK that talks to a backend on the office Wi-Fi.
 *                         Never set it for a build staff use.
 *
 * The `production` profile refuses to build with http allowed or a non-https
 * API URL. The app checks the same at start-up (src/api/client.ts).
 *
 * EAS project: the app has none yet. Run `eas init` once (owner's Expo account)
 * — it writes extra.eas.projectId, which phone notifications need. Until then
 * the app works but registers no phone for notifications.
 */
module.exports = ({ config }) => {
  const allowHttp = process.env.RVCHATS_ALLOW_HTTP === '1';
  const profile = process.env.EAS_BUILD_PROFILE || '';
  const apiUrl = process.env.EXPO_PUBLIC_API_URL || config.extra?.apiUrl || '';

  if (profile === 'production') {
    if (allowHttp) throw new Error('production build: RVCHATS_ALLOW_HTTP must not be set (https only)');
    if (!/^https:\/\//.test(apiUrl)) throw new Error(`production build: API URL must be https, got "${apiUrl}"`);
  }

  const out = { ...config, extra: { ...config.extra, allowHttp } };
  if (!allowHttp) return out;
  return {
    ...out,
    plugins: [...(config.plugins ?? []), ['expo-build-properties', { android: { usesCleartextTraffic: true } }]],
  };
};
