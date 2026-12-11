/**
 * Wraps app.json with the push-notification settings that must NOT be committed.
 * Both are optional: without them the app builds and runs, it just gets no
 * pushes (src/push/push.ts reports 'not-configured' and never asks permission).
 *
 *   EAS_PROJECT_ID         the Expo/EAS project id; Expo push tokens need it.
 *   GOOGLE_SERVICES_JSON   path to Firebase's google-services.json (Android
 *                          FCM). Same name as every other Autobacs app: on EAS
 *                          it is a "file" variable in the `preview`
 *                          environment, and the GitHub APK workflow reads it by
 *                          this name. Locally, drop it at ./google-services.json
 *                          (git-ignored). GOOGLE_SERVICES_FILE is still read as
 *                          an older alias. iOS uses APNs keys held by EAS.
 */
const fs = require('fs');
const path = require('path');

/** The Firebase file to use, or null: env variable first, then the local file. */
function firebaseFile(env = process.env, exists = fs.existsSync) {
  for (const candidate of [env.GOOGLE_SERVICES_JSON, env.GOOGLE_SERVICES_FILE]) {
    if (candidate && exists(candidate)) return candidate;
  }
  return exists(path.join(__dirname, 'google-services.json')) ? './google-services.json' : null;
}

function withPush(config, env = process.env, exists = fs.existsSync) {
  const projectId = env.EAS_PROJECT_ID || config.extra?.eas?.projectId;
  const googleServicesFile = firebaseFile(env, exists) || config.android?.googleServicesFile;
  return {
    ...config,
    android: { ...config.android, ...(googleServicesFile ? { googleServicesFile } : {}) },
    extra: { ...config.extra, ...(projectId ? { eas: { ...config.extra?.eas, projectId } } : {}) },
  };
}

module.exports = ({ config }) => withPush(config);
module.exports.withPush = withPush;
