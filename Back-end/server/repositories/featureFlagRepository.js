import FeatureFlag from '../models/FeatureFlag.js';

/**
 * FeatureFlag data access (services/featureFlagService.js). Passthrough so query
 * chaining is preserved while the model import stays in the repository layer.
 */
class FeatureFlagRepository {
  find(...args) { return FeatureFlag.find(...args); }
  findOne(...args) { return FeatureFlag.findOne(...args); }
  findOneAndUpdate(...args) { return FeatureFlag.findOneAndUpdate(...args); }
}

export default new FeatureFlagRepository();
