/**
 * Wraps app.json with the push-notification settings that must NOT be committed.
 * Both are optional: without them the app builds and runs, it just gets no
 * pushes (src/push/push.ts reports 'not-configured' and never asks permission).
 *
 *   EAS_PROJECT_ID         the Expo/EAS project id; Expo push tokens need it.
 *   GOOGLE_SERVICES_FILE   path to the Firebase google-services.json (Android
 *                          FCM). On EAS, upload it as a "file" secret and point
 *                          this variable at it. iOS uses APNs keys held by EAS.
 */
module.exports = ({ config }) => {
  const projectId = process.env.EAS_PROJECT_ID || config.extra?.eas?.projectId;
  const googleServicesFile = process.env.GOOGLE_SERVICES_FILE || config.android?.googleServicesFile;
  return {
    ...config,
    android: { ...config.android, ...(googleServicesFile ? { googleServicesFile } : {}) },
    extra: { ...config.extra, ...(projectId ? { eas: { ...config.extra?.eas, projectId } } : {}) },
  };
};
