import BaseRepository from './baseRepository.js';
import Installer, { WEEK_DAYS } from '../models/Installer.js';

export { WEEK_DAYS };

/**
 * Installer data access (Installer Finder). Pure data queries; what "public",
 * "listable" or "valid" means lives in services/installerService.js.
 */
class InstallerRepository extends BaseRepository {
  constructor() {
    super(Installer);
  }

  /** One keyset page: sorted, limited, projected, lean. `firstPhoto` keeps one photo per row. */
  findPage(query, { sort, limit, select, firstPhoto = false }) {
    let q = Installer.find(query).sort(sort).limit(limit).select(select);
    if (firstPhoto) q = q.slice('photos', 1);
    return q.lean();
  }

  findOneLean(query, select = null) {
    const q = Installer.findOne(query);
    return (select ? q.select(select) : q).lean();
  }

  findByIdLean(id) {
    return Installer.findById(id).lean();
  }

  /** A hydrated document, for set + save (keeps the pre-validate hook in play). */
  findDocById(id) {
    return Installer.findById(id);
  }

  countMatching(query) {
    return Installer.countDocuments(query);
  }

  createOne(data) {
    return Installer.create(data);
  }

  deleteById(id) {
    return Installer.findByIdAndDelete(id).lean();
  }

  /** slug + updatedAt rows for the sitemap, newest first, bounded. */
  findSitemapRows(query, limit) {
    return Installer.find(query).select('slug updatedAt').sort({ updatedAt: -1 }).limit(limit).lean();
  }
}

export default new InstallerRepository();
