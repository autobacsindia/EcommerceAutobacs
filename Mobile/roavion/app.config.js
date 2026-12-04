/**
 * Push-notification settings layered on top of app.json, read from the build
 * environment so no key or project id is ever committed.
 *
 *   EAS_PROJECT_ID         the Expo (EAS) project id. Without it the app cannot get a
 *                          push token, and push stays a quiet no-op (src/notifications/push.ts).
 *   GOOGLE_SERVICES_JSON   path to Firebase's google-services.json (Android / FCM).
 *                          On EAS, upload it as a "file" environment variable with this
 *                          name; locally, point it at a file outside the repo.
 *
 * iOS needs nothing here: EAS manages the APNs key on the Expo side.
 * Everything else lives in app.json, unchanged.
 */
module.exports = ({ config }) => {
  const projectId = process.env.EAS_PROJECT_ID || config.extra?.eas?.projectId;
  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON || config.android?.googleServicesFile;
  return {
    ...config,
    android: {
      ...config.android,
      ...(googleServicesFile ? { googleServicesFile } : {}),
    },
    extra: {
      ...config.extra,
      ...(projectId ? { eas: { ...config.extra?.eas, projectId } } : {}),
    },
  };
};
