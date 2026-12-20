/**
 * Feature switches: read (every app) and change (Developer head only).
 *
 * Read path, per app:   Redis `public:features:<app>` → MongoDB → coded defaults.
 *   - Redis down / miss: read MongoDB and refill the cache.
 *   - MongoDB down: answer the coded defaults with `degraded: true` — never throw, so a
 *     flag outage can't crash a page or lock staff out of a screen. The answer is NOT
 *     cached, so the real values return as soon as MongoDB does.
 *
 * Write path: upsert the row → purge that app's cache key → push a live event to open
 * staff-panel tabs (routes/chat.js stream) → audit log. Mobile apps and the storefront
 * pick the change up on their next poll / app-foreground (seconds to a minute).
 *
 * `version` is the newest change time (ms) for the app, 0 when nothing was changed:
 * clients compare it to skip work when nothing moved.
 */
import featureFlagRepository from '../repositories/featureFlagRepository.js';
import cacheService from './cacheService.js';
import auditLogger from './auditLogger.js';
import { publishChatEvent } from './chatEvents.js';
import {
  FEATURE_APPS,
  FEATURE_APP_KEYS,
  FEATURE_FLAGS,
  FEATURE_CACHE_TTL,
  FEATURE_EVENT,
  defaultFlagsFor,
  featureCacheKey,
  findFlagDef,
} from '../config/featureFlags.js';

export class FeatureFlagError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Merge stored rows over the coded defaults; rows for unlisted keys are ignored. */
function resolve(app, rows) {
  const flags = defaultFlagsFor(app);
  let version = 0;
  for (const row of rows) {
    if (!Object.prototype.hasOwnProperty.call(flags, row.key)) continue;
    flags[row.key] = row.enabled === true;
    const t = new Date(row.updatedAt).getTime();
    if (Number.isFinite(t) && t > version) version = t;
  }
  return { flags, version };
}

/**
 * The switches of one app, for that app to read. Never throws.
 * @returns {Promise<{ app, flags: Record<string, boolean>, version: number, degraded?: true }>}
 */
export async function getAppFlags(app) {
  const key = featureCacheKey(app);
  const cached = await cacheService.get(key); // returns null on any Redis error
  if (cached && typeof cached === 'object' && cached.flags) return { app, ...cached };

  let rows;
  try {
    rows = await featureFlagRepository.find({ app }, { key: 1, enabled: 1, updatedAt: 1, _id: 0 }).lean();
  } catch (err) {
    console.error(`[features] read failed for ${app}, serving coded defaults:`, err?.message);
    return { app, flags: defaultFlagsFor(app), version: 0, degraded: true };
  }
  const payload = resolve(app, rows);
  try {
    await cacheService.set(key, payload, FEATURE_CACHE_TTL);
  } catch (err) {
    console.warn('[features] cache write failed:', err?.message);
  }
  return { app, ...payload };
}

/**
 * Is this switch on? For a server-side gate. Never throws: an unknown key or a flag
 * outage answers the coded default (on), so a switch problem cannot stop a feature.
 */
export async function isFeatureOn(app, key) {
  const def = findFlagDef(app, key);
  if (!def) return true;
  const { flags } = await getAppFlags(app);
  return typeof flags[key] === 'boolean' ? flags[key] : def.defaultEnabled;
}

/** Every app with every switch and who last changed it — for the switch page. */
export async function listAllFlags() {
  const rows = await featureFlagRepository.find({}).populate('updatedBy', 'name').lean();
  const byApp = new Map();
  for (const row of rows) {
    if (!byApp.has(row.app)) byApp.set(row.app, new Map());
    byApp.get(row.app).set(row.key, row);
  }
  return FEATURE_APP_KEYS.map((app) => ({
    app,
    label: FEATURE_APPS[app].label,
    audience: FEATURE_APPS[app].audience,
    flags: FEATURE_FLAGS[app].map((def) => {
      const row = byApp.get(app)?.get(def.key);
      return {
        key: def.key,
        label: def.label,
        description: def.description,
        risky: def.risky,
        defaultEnabled: def.defaultEnabled,
        enabled: row ? row.enabled === true : def.defaultEnabled,
        updatedAt: row?.updatedAt ?? null,
        updatedBy: row ? (row.updatedBy?.name || row.updatedByName || null) : null,
      };
    }),
  }));
}

/** Drop the app's cached answer. Logged, never thrown: the row is already saved. */
async function purge(app) {
  try {
    await cacheService.delete(featureCacheKey(app));
  } catch (err) {
    console.error(`[features] cache purge failed for ${app} (TTL will expire it):`, err?.message);
  }
}

/**
 * Turn one switch on or off. A risky switch turned OFF needs `confirm` equal to its
 * label (case and surrounding spaces ignored).
 * @throws {FeatureFlagError} 404 unknown app/switch, 400 bad input or missing confirm
 */
export async function setFlag({ app, key, enabled, confirm, req }) {
  const def = findFlagDef(app, key);
  if (!def) throw new FeatureFlagError(404, 'No such switch');
  if (typeof enabled !== 'boolean') throw new FeatureFlagError(400, '`enabled` must be true or false');
  if (def.risky && enabled === false) {
    const typed = typeof confirm === 'string' ? confirm.trim().toLowerCase() : '';
    if (typed !== def.label.trim().toLowerCase()) {
      throw new FeatureFlagError(400, `Type "${def.label}" to confirm turning this off`);
    }
  }

  const before = await featureFlagRepository.findOne({ app, key }, { enabled: 1 }).lean();
  const from = before ? before.enabled : def.defaultEnabled;

  const row = await featureFlagRepository.findOneAndUpdate(
    { app, key },
    { $set: { enabled, updatedBy: req.user._id, updatedByName: req.user.name || null } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true, runValidators: true },
  ).lean();

  await purge(app);
  const { version } = await getAppFlags(app); // refills the cache with the new value
  publishChatEvent({ type: FEATURE_EVENT, app, version }).catch(() => {});
  auditLogger.logAction(req, 'UPDATE', 'FeatureFlag', `${app}:${key}`, { app, key, from, to: enabled });

  return { app, key, enabled: row.enabled, version, changed: from !== enabled };
}

export default { getAppFlags, isFeatureOn, listAllFlags, setFlag, FeatureFlagError };
