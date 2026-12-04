/**
 * Wraps app.json. One build-time switch:
 *
 *   TEAM_ALLOW_HTTP=1  lets the app call a plain http:// server, for a test APK
 *                      that talks to a backend on the office Wi-Fi (eas.json
 *                      profile "lan"). Android blocks http in release builds,
 *                      so without this the app could not reach it. Never set it
 *                      for a build staff use: real builds talk to https only.
 *
 *   GOOGLE_SERVICES_JSON  path to Firebase's google-services.json, for real
 *                      Android push (FCM). Set it as an EAS "file" environment
 *                      variable (eas env:create --type file); never commit the
 *                      file. Without it the app still builds and runs — the
 *                      push token request fails softly and staff still see
 *                      every alert in the in-app Notifications list. iOS push
 *                      uses the APNs key EAS stores; no file needed here.
 *
 * The `production` profile (the APK staff install from WhatsApp) refuses to
 * build with http allowed or with a non-https API URL, so a test setting can
 * never leak into the real app. The app checks the same at start-up
 * (src/api/client.ts).
 */
module.exports = ({ config }) => {
  const allowHttp = process.env.TEAM_ALLOW_HTTP === '1';
  const profile = process.env.EAS_BUILD_PROFILE || '';
  const apiUrl = process.env.EXPO_PUBLIC_API_URL || config.extra?.apiUrl || '';

  if (profile === 'production') {
    if (allowHttp) throw new Error('production build: TEAM_ALLOW_HTTP must not be set (https only)');
    if (!/^https:\/\//.test(apiUrl)) throw new Error(`production build: API URL must be https, got "${apiUrl}"`);
  }

  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON || '';
  const out = {
    ...config,
    android: { ...config.android, ...(googleServicesFile ? { googleServicesFile } : null) },
    extra: { ...config.extra, allowHttp, pushConfigured: !!googleServicesFile },
  };
  if (!allowHttp) return out;
  return {
    ...out,
    plugins: [...(config.plugins ?? []), ['expo-build-properties', { android: { usesCleartextTraffic: true } }]],
  };
};
