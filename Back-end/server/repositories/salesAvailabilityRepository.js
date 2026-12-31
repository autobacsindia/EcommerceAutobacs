import SalesAvailability from '../models/SalesAvailability.js';

/** Availability rows (models/SalesAvailability.js): one per salesperson, read by id. */
class SalesAvailabilityRepository {
  findFor(userIds) {
    return SalesAvailability.find({ _id: { $in: userIds } }).limit(200).lean();
  }

  set(userId, { status, until, setBy, setByName, setAt }) {
    return SalesAvailability.findByIdAndUpdate(
      userId, { $set: { status, until, setBy, setByName, setAt } }, { upsert: true, returnDocument: 'after' },
    ).lean();
  }

  noteExotel(userId, available, at) {
    return SalesAvailability.updateOne({ _id: userId }, { $set: { exotel: { available, at } } }, { upsert: true });
  }
}

export default new SalesAvailabilityRepository();
