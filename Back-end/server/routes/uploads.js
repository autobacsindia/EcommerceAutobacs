/**
 * Upload signature + cleanup routes.
 *
 * Issues short-lived signatures so the admin browser can upload image bytes
 * DIRECTLY to Cloudinary (bypassing our API + the ~4.5 MB proxy request-body
 * limit) and then send back only the resulting { url, public_id }.
 *
 * The API secret never leaves the server. The target folder is constrained to a
 * server-side allowlist so a client can't write into arbitrary Cloudinary paths.
 */
import express from "express";
import { asyncHandler } from "../middleware/errorMiddleware.js";
import { protect, adminOrTeams } from "../middleware/authMiddleware.js";
import { generateUploadSignature, deleteManyFromCloudinary } from "../utils/cloudinaryHelpers.js";
import { storageProvider } from "../config/storage.js";
import { enqueueVariantGeneration } from "../queue/queues.js";
import { buildR2UploadTargets } from "../services/storage/uploadTargets.js";
import { deleteObjects } from "../services/storage/r2Provider.js";
import { isSharedLegacyKey } from "../services/storage/sharedLegacyKeys.js";

const router = express.Router();

// Short client-facing keys → the only base folders admins may upload into.
// Must match the folders that already exist in Cloudinary.
const ALLOWED_FOLDERS = {
  products:   "autobacs/products",
  brands:     "autobacs/brands",
  vehicles:   "autobacs/vehicle and makes",
  categories: "autobacs/categories",
  articles:   "autobacs/articles",
  media:      "autobacs/media",
  promos:     "autobacs/promo-banners",
  spin:       "autobacs/spin-prizes",
  installers: "autobacs/installers",
};

/**
 * The folders the marketing team may upload into: blog, media, banners, spin
 * prizes, and the catalogue (products, brands, categories, vehicles) it edits.
 */
const MARKETING_FOLDERS = ["articles", "media", "promos", "spin", "products", "brands", "categories", "vehicles"];

/**
 * The folders each team may upload into. Operations manages the installer map
 * (owner, 2026-12-14), so it gets installer photos and nothing else.
 */
const TEAM_FOLDERS = { marketing: MARKETING_FOLDERS, operations: ["installers"] };
const uploaders = adminOrTeams(...Object.keys(TEAM_FOLDERS));
/** Folder keys this user may write to; admins pass every check before this is read. */
const foldersFor = (user) => TEAM_FOLDERS[user?.staff?.team] ?? [];

/** A 24-char hex Mongo ObjectId — the only per-entity subfolder we accept. */
const OBJECT_ID = /^[a-f0-9]{24}$/i;

// @route   POST /uploads/signature
// @desc    Issue a signed params set for a direct browser→Cloudinary upload
// @access  Private/Admin
router.post(
  "/signature",
  protect,
  uploaders,
  asyncHandler(async (req, res) => {
    const key = typeof req.body?.folder === "string" ? req.body.folder : "products";
    // Marketing uploads only into its own areas — never catalogue imagery, and
    // never by falling back to the products folder on an unknown key.
    if (req.user.role !== "admin" && !foldersFor(req.user).includes(key)) {
      return res.status(403).json({ success: false, message: "You can't upload images into that folder." });
    }
    let folder = ALLOWED_FOLDERS[key] || ALLOWED_FOLDERS.products;

    // Optional per-entity subfolder (e.g. autobacs/products/<productId>) so
    // assets stay grouped for bulk-delete/debugging. Only a valid ObjectId is
    // accepted — never a client-supplied arbitrary path.
    const subId = req.body?.subId;
    if (subId && OBJECT_ID.test(String(subId))) {
      folder = `${folder}/${subId}`;
    }

    /*
      The response is a DISCRIMINATED UNION, not two shapes the client has to
      sniff. Cloudinary hands back one reusable signature for the folder; R2
      needs a presigned PUT per object, so it returns one target per file. The
      client branches on `provider`, which makes a half-migrated deployment
      explicit instead of something inferred from which fields happen to exist.

      `STORAGE_PROVIDER` is read per request, so flipping it is an env change
      plus a restart — and flipping it back is the rollback.
    */
    if (storageProvider() === 'r2') {
      const uploads = await buildR2UploadTargets({ folder, files: req.body?.files });

      /*
        Ask for AVIF/WebP derivatives now, while we still have the keys.

        This is the ONLY point every public direct upload passes through, which
        is why it happens here rather than in the seven controllers that persist
        an image ref — one missed call site there is a silent gap where images
        serve at full size forever.

        The object does not exist yet: the browser has only just been handed the
        URL. The job is delayed and the worker retries, treating "not there yet"
        as ordinary. Best-effort throughout — variants are an optimisation, and
        the image Worker serves the original when one is missing, so a queue
        outage must never fail an upload.
      */
      uploads.forEach((u) => enqueueVariantGeneration(u.key));

      return res.json({ success: true, provider: 'r2', folder, uploads });
    }

    return res.json({ success: true, provider: 'cloudinary', ...generateUploadSignature({ folder }) });
  })
);

// @route   POST /uploads/cleanup
// @desc    Best-effort delete of assets a client uploaded directly but couldn't
//          attach to a record (e.g. a mid-batch failure aborted the save).
// @access  Private/Admin, or marketing staff for their own folders only
router.post(
  "/cleanup",
  protect,
  uploaders,
  asyncHandler(async (req, res) => {
    const raw = Array.isArray(req.body?.publicIds) ? req.body.publicIds : [];
    // Marketing may only tidy up the folders it can upload into — never catalogue
    // imagery. A trailing "/" stops "autobacs/media" matching "autobacs/media-x".
    const prefixes = req.user.role === "admin"
      ? ["autobacs/"]
      : foldersFor(req.user).map((k) => `${ALLOWED_FOLDERS[k]}/`);
    // Only our own folders, capped — never let a client delete an arbitrary asset.
    const ids = raw
      .filter((id) => typeof id === "string" && !id.includes("..") && prefixes.some((p) => id.startsWith(p)))
      // Rehosted WordPress files are shared by many documents and never come
      // from an upload batch, so this cleanup endpoint must never remove one.
      .filter((id) => !isSharedLegacyKey(id))
      .slice(0, 20);
    if (!ids.length) return res.json({ success: true, deleted: 0 });

    /*
      Clean up wherever the batch was written. Routed on the CURRENT provider
      rather than probing both: this endpoint only ever tidies up a batch that
      failed moments ago, so it is always the store the signature endpoint just
      handed out. Assets from before a provider flip are cleaned by their own
      delete paths, which carry the ref and its `provider`.
    */
    if (storageProvider() === 'r2') {
      await deleteObjects({ keys: ids, scope: 'public' });
    } else {
      await deleteManyFromCloudinary(ids);
    }
    res.json({ success: true, deleted: ids.length });
  })
);

export default router;
