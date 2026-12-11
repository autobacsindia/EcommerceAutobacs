/**
 * Phone-only APKs: build the native code for 64-bit ARM (arm64-v8a) only.
 *
 * WHY: by default an APK carries four copies of every native library (arm64,
 * 32-bit ARM, and two emulator types). WebRTC alone is ~13 MB a copy, so the
 * APK was ~150 MB. Owner decision 2026-12-11: arm64 only (~35–45 MB). Phones
 * from before ~2017 (32-bit only) can no longer install it.
 *
 * Writes `reactNativeArchitectures` into android/gradle.properties at prebuild,
 * so every build (GitHub's `eas build --local` and Expo cloud) gets it.
 * `npx expo run:android` still builds for the connected emulator, because it
 * passes -PreactNativeArchitectures on the command line, which wins.
 * ANDROID_ABIS=arm64-v8a,x86_64 overrides it for a one-off build.
 *
 * The same file sits in every app under Mobile/*\/plugins — keep them equal.
 */
const { withGradleProperties } = require('expo/config-plugins');

const KEY = 'reactNativeArchitectures';
const DEFAULT_ABIS = 'arm64-v8a';
const KNOWN = ['arm64-v8a', 'armeabi-v7a', 'x86', 'x86_64'];

/** The ABI list to build: ANDROID_ABIS if set and valid, else arm64 only. */
function abisFrom(env = process.env) {
  const raw = (env.ANDROID_ABIS || '').trim();
  if (!raw) return DEFAULT_ABIS;
  const list = raw.split(',').map((s) => s.trim()).filter(Boolean);
  const bad = list.filter((a) => !KNOWN.includes(a));
  if (bad.length || !list.length) throw new Error(`ANDROID_ABIS has unknown ABI(s): ${bad.join(', ') || raw}`);
  return list.join(',');
}

/** Sets (or replaces) the one gradle property. Pure. */
function setAbis(props, abis) {
  const rest = props.filter((p) => !(p.type === 'property' && p.key === KEY));
  return [...rest, { type: 'property', key: KEY, value: abis }];
}

const withAndroidAbis = (config) =>
  withGradleProperties(config, (c) => {
    c.modResults = setAbis(c.modResults, abisFrom());
    return c;
  });

module.exports = withAndroidAbis;
module.exports.abisFrom = abisFrom;
module.exports.setAbis = setAbis;
