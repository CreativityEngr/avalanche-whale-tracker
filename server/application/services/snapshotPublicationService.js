const { assertSnapshotEligible } = require("./intelligenceLifecycle");

class SnapshotPublicationService {
  constructor({ storage }) {
    this.storage = storage;
  }

  async publish(generation) {
    const sourceStates = generation?.sourceStates || [];
    const shadow = generation?.shadow === true;
    if (!sourceStates.length && !shadow) {
      throw new Error("Snapshot publication requires validated persisted source states");
    }
    sourceStates.forEach(assertSnapshotEligible);
    if (Number(generation.completenessScore) < 0.8 && !shadow) {
      throw new Error("Incomplete snapshot generations cannot be published");
    }
    return this.storage.publishSnapshotGeneration({
      ...generation,
      diagnostics: { ...(generation.diagnostics || {}), shadow },
      sourceStates: undefined,
    });
  }
}

module.exports = { SnapshotPublicationService };
