import InstallerMessageConfig from '../models/InstallerMessageConfig.js';

/** The saved wording of the installation-date email. Data access only. */
const ID = 'default';
const installerMessageRepository = {
  find: () => InstallerMessageConfig.findById(ID).lean(),
  /** Compare-and-set on `rev`; null when someone saved first. */
  async save(rev, set) {
    if (rev === 0) {
      try {
        return (await InstallerMessageConfig.create({ _id: ID, ...set, rev: 1 })).toObject();
      } catch (err) {
        if (err?.code !== 11000) throw err;
        return null;
      }
    }
    return InstallerMessageConfig.findOneAndUpdate({ _id: ID, rev }, { $set: set, $inc: { rev: 1 } }, { returnDocument: 'after', runValidators: true }).lean();
  },
};

export default installerMessageRepository;
