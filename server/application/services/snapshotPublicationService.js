const { assertSnapshotEligible } = require("./intelligenceLifecycle");

class SnapshotPublicationService {
  constructor({ storage }) {
    this.storage = storage;
  }

  async publish(generation) {
    const sourceStates = generation?.sourceStates || [];
    if (!sourceStates.length) {
      throw new Error("Snapshot publication requires validated persisted source states");
    }
    sourceStates.forEach(assertSnapshotEligible);
    if (Number(generation.completenessScore) < 0.8) {
      throw new Error("Incomplete snapshot generations cannot be published");
    }
    return this.storage.publishSnapshotGeneration({ ...generation, sourceStates: undefined });
  }
}

module.exports = { SnapshotPublicationService };
