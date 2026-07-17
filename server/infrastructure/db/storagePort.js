class StoragePort {
  async writeCanonicalEvents(_events) {
    throw new Error("StoragePort.writeCanonicalEvents must be implemented");
  }

  async writeEventIntelligence(_records) {
    throw new Error("StoragePort.writeEventIntelligence must be implemented");
  }

  async publishSnapshotGeneration(_generation) {
    throw new Error("StoragePort.publishSnapshotGeneration must be implemented");
  }

  async getPublishedSnapshot(_surface, _timeframe) {
    throw new Error("StoragePort.getPublishedSnapshot must be implemented");
  }

  async getReadiness() {
    throw new Error("StoragePort.getReadiness must be implemented");
  }
}

module.exports = { StoragePort };
