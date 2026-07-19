const { createHttpTransport } = require("./httpTransport");
const { createProviderResult, normalizeAddress } = require("./providerResult");

class DexScreenerAdapter {
  constructor(options = {}) {
    this.name = "dexscreener";
    this.capabilities = ["prices"];
    this.baseUrl = options.baseUrl || "https://api.dexscreener.com/token-pairs/v1/avalanche";
    this.request = options.request || createHttpTransport({ timeoutMs: 3500, maxRetries: 1, ...options });
  }

  async getTokenPrice(tokenAddress) {
    const address = normalizeAddress(tokenAddress);
    if (!address) throw new TypeError("DexScreener price lookup requires a valid token address");
    const payload = await this.request(`${this.baseUrl}/${address}`);
    const pairs = Array.isArray(payload) ? payload : payload.pairs || [];
    const pair = pairs
      .filter((item) => Number(item.priceUsd) > 0)
      .sort((a, b) => Number(b.liquidity?.usd || 0) - Number(a.liquidity?.usd || 0))[0];
    const observedAt = new Date().toISOString();
    return createProviderResult({
      provider: this.name,
      capability: "prices",
      records: pair ? [{
        assetAddress: address,
        symbol: String(pair.baseToken?.symbol || "").toUpperCase(),
        priceUsd: String(pair.priceUsd),
        change24hPercent: Number.isFinite(Number(pair.priceChange?.h24)) ? Number(pair.priceChange.h24) : null,
        liquidityUsd: Number(pair.liquidity?.usd || 0),
        observedAt,
      }] : [],
      coverage: { complete: Boolean(pair), newestTimestamp: observedAt, reason: pair ? null : "no-liquid-pair" },
    });
  }
}

module.exports = { DexScreenerAdapter };
