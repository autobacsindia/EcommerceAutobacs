/**
 * Phone-side capture for a punch: the location reading and the face frames.
 * The phone only REPORTS (position, accuracy, mock flag, frames); the server
 * decides geofence, liveness and match.
 */
import * as Location from 'expo-location';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';
import type { Frame } from '../api/types';
import { RECENT_FIX_MAX_ACCURACY_M, RECENT_FIX_MAX_AGE_MS, recentFixIsEnough, type SiteRules } from './faceCapture';

export type Reading = { lat: number; lng: number; accuracyM: number | null; mocked: boolean };

export type LocationResult = { ok: true; reading: Reading } | { ok: false; reason: 'denied' | 'off' | 'failed' };

/** A fix that never comes must end in "try again", not a camera screen that waits for ever. */
const LOCATION_LIMIT_MS = 30_000;

const toReading = (pos: Location.LocationObject): Reading => ({
  lat: pos.coords.latitude,
  lng: pos.coords.longitude,
  accuracyM: pos.coords.accuracy ?? null,
  // Android sets this when a fake-GPS app supplies the position.
  mocked: pos.mocked === true,
});

/** The reading Today took seconds ago, when it clearly says "at work"; otherwise null. */
async function recentReading(rules: SiteRules): Promise<Reading | null> {
  try {
    const pos = await Location.getLastKnownPositionAsync({ maxAge: RECENT_FIX_MAX_AGE_MS, requiredAccuracy: RECENT_FIX_MAX_ACCURACY_M });
    const reading = pos ? toReading(pos) : null;
    return reading && recentFixIsEnough(reading, rules) ? reading : null;
  } catch {
    return null; // only a short cut: the fresh reading below decides
  }
}

function withLimit<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Location took too long')), ms);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

export async function readLocation(rules: SiteRules): Promise<LocationResult> {
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') return { ok: false, reason: 'denied' };
    if (!(await Location.hasServicesEnabledAsync())) return { ok: false, reason: 'off' };
    const recent = await recentReading(rules);
    if (recent) return { ok: true, reading: recent };
    const pos = await withLimit(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }), LOCATION_LIMIT_MS);
    return { ok: true, reading: toReading(pos) };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

/**
 * Shrink a camera picture to a 720 px wide JPEG (well under the server's
 * 1.5 MB limit) and delete the full-size original straight away.
 */
export async function shrinkFrame(uri: string): Promise<Frame> {
  const img = await ImageManipulator.manipulate(uri).resize({ width: 720 }).renderAsync();
  const out = await img.saveAsync({ compress: 0.7, format: SaveFormat.JPEG });
  if (Platform.OS !== 'web') {
    try {
      const original = new File(uri);
      if (original.exists) original.delete();
    } catch {
      /* the cache is swept by the OS anyway */
    }
  }
  return { uri: out.uri, mimeType: 'image/jpeg' };
}
