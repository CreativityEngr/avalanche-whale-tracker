class LegacyIntelligenceAdapter {
  constructor(legacyService = require("../services/whaleService")) {
    this.legacyService = legacyService;
  }

  resolveTimeframe(value) {
    return this.legacyService.resolveTimeframe(value);
  }

  async getIntelligence(timeframe, options = {}) {
    const resolvedTimeframe = this.resolveTimeframe(timeframe);
    const payload = await this.legacyService.getWhaleIntelligence(resolvedTimeframe, options);
    return {
      apiVersion: "v1",
      source: "legacy-compatibility",
      ...payload,
      timeframe: resolvedTimeframe,
    };
  }

  async getActivity() {
    const payload = await this.legacyService.getHighValueActivityIntelligence();
    return {
      apiVersion: "v1",
      source: "legacy-compatibility",
      ...payload,
    };
  }
}

module.exports = { LegacyIntelligenceAdapter };
