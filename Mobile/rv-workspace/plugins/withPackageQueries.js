/**
 * Android 11+ hides other apps from this one unless the manifest names them in
 * <queries>. Without it, "is RV Chats installed / open it" cannot see RV Chats
 * even when it is on the phone. This adds <package android:name="…"/> entries.
 */
const { withAndroidManifest } = require('expo/config-plugins');

function addPackageQueries(manifest, packages) {
  const root = manifest.manifest;
  root.queries = root.queries ?? [{}];
  const q = root.queries[0];
  q.package = q.package ?? [];
  for (const name of packages) {
    if (!q.package.some((p) => p.$?.['android:name'] === name)) q.package.push({ $: { 'android:name': name } });
  }
  return manifest;
}

const withPackageQueries = (config, packages = []) =>
  withAndroidManifest(config, (c) => {
    c.modResults = addPackageQueries(c.modResults, packages);
    return c;
  });

module.exports = withPackageQueries;
module.exports.addPackageQueries = addPackageQueries;
