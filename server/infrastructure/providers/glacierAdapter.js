const { createHttpTransport } = require("./httpTransport");
const { createProviderResult, normalizeAddress, normalizeHash, normalizeInteger, normalizeTimestamp } = require("./providerResult");

class GlacierAdapter {
  constructor(options = {}) {
    this.name = "glacier";
    this.capabilities = ["live-transfers", "balances"];
    this.baseUrl = options.baseUrl || "https://data-api.avax.network/v1";
    this.chainId = String(options.chainId || 43114);
    this.apiKey = options.apiKey || "";
    this.request = options.request || createHttpTransport(options);
  }

  async discoverTransactions(options = {}) {
    const url = new URL(`${this.baseUrl}/chains/${this.chainId}/transactions`);
    url.searchParams.set("pageSize", String(options.pageSize || 100));
    url.searchParams.set("status", "success");
    if (options.pageToken) url.searchParams.set("pageToken", options.pageToken);
    const payload = await this.request(url, { headers: this.headers() });
    const rows = payload.transactions || payload.items || [];
    return createProviderResult({
      provider: this.name,
      capability: "live-transfers",
      records: rows.map(normalizeGlacierTransaction).filter(Boolean),
      checkpoint: payload.nextPageToken ? { pageToken: payload.nextPageToken } : null,
      coverage: coverageFromRecords(rows, !payload.nextPageToken),
    });
  }

  async getBalance(address) {
    const normalized = normalizeAddress(address);
    if (!normalized) throw new TypeError("Glacier balance lookup requires a valid address");
    const payload = await this.request(
      `${this.baseUrl}/chains/${this.chainId}/addresses/${normalized}/balances:getNative`,
      { headers: this.headers() },
    );
    return createProviderResult({
      provider: this.name,
      capability: "balances",
      records: [{ address: normalized, rawBalance: normalizeInteger(payload.nativeTokenBalance?.balance || payload.balance), observedAt: new Date().toISOString() }],
      coverage: { complete: true },
    });
  }

  headers() {
    return this.apiKey ? { "x-glacier-api-key": this.apiKey } : {};
  }
}

function normalizeGlacierTransaction(row) {
  const txHash = normalizeHash(row.txHash || row.hash);
  const fromAddress = normalizeAddress(row.from?.address || row.fromAddress || row.from);
  const toAddress = normalizeAddress(row.to?.address || row.toAddress || row.to);
  const occurredAt = normalizeTimestamp(row.blockTimestampMilliseconds || row.blockTimestamp || row.timestamp);
  if (!txHash || !fromAddress || !toAddress || !occurredAt) return null;
  return {
    providerRecordId: txHash,
    chainId: 43114,
    txHash,
    blockNumber: Number(row.blockNumber || row.block?.number || 0),
    occurredAt,
    fromAddress,
    toAddress,
    rawValue: normalizeInteger(row.nativeTransaction?.value || row.value),
    status: String(row.status || "success").toLowerCase(),
  };
}

function coverageFromRecords(rows, exhausted) {
  const timestamps = rows.map((row) => normalizeTimestamp(row.blockTimestampMilliseconds || row.blockTimestamp || row.timestamp)).filter(Boolean).sort();
  return { complete: exhausted, oldestTimestamp: timestamps[0] || null, newestTimestamp: timestamps.at(-1) || null };
}

module.exports = { GlacierAdapter, normalizeGlacierTransaction };
