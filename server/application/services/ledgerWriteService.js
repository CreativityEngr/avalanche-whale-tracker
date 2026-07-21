class LedgerWriteService {
  constructor({ storage, normalizer }) {
    this.storage = storage;
    this.normalizer = normalizer;
  }

  async persistProviderResult(providerResult, options = {}) {
    const normalized = this.normalizer.normalizeProviderResult(providerResult);
    const checkpoint = options.checkpoint || (providerResult.checkpoint && {
      syncKey: `${providerResult.provider}:${options.assetSymbol || providerResult.capability}`,
      provider: providerResult.provider,
      assetSymbol: options.assetSymbol || null,
      cursor: providerResult.checkpoint,
      lastSyncedAt: providerResult.coverage?.oldestTimestamp || providerResult.observedAt,
      status: providerResult.coverage?.complete ? "complete" : "running",
    });
    const write = await this.storage.writeCanonicalEvents(normalized.events, {
      providerEventIds: normalized.providerEventIds,
      checksums: normalized.checksums,
      checkpoint,
    });
    return {
      ...write,
      rejected: normalized.rejected,
      normalized: normalized.events.length,
      eventIds: normalized.events.map((event) => event.eventId),
    };
  }
}

module.exports = { LedgerWriteService };
