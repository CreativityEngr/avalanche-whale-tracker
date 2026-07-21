const { createHttpTransport } = require("./httpTransport");
const { createProviderResult, normalizeAddress, normalizeHash, normalizeInteger, normalizeTimestamp } = require("./providerResult");

class EtherscanCompatibleAdapter {
  constructor(options) {
    this.name = options.name;
    this.capabilities = options.capabilities;
    this.baseUrl = options.baseUrl;
    this.apiKey = options.apiKey || "";
    this.chainId = String(options.chainId || 43114);
    this.includeChainId = options.includeChainId === true;
    this.nativeCapability = options.nativeCapability || "historical-native";
    this.tokenCapability = options.tokenCapability || "historical-token";
    this.request = options.request || createHttpTransport(options);
  }

  async discoverAddressTransactions(address, options = {}) {
    return this.accountRequest("txlist", address, options, this.nativeCapability);
  }

  async discoverTokenTransfers(address, options = {}) {
    return this.accountRequest("tokentx", address, options, this.tokenCapability);
  }

  async accountRequest(action, address, options, capability) {
    const normalized = normalizeAddress(address);
    if (!normalized) throw new TypeError(`${this.name} requires a valid address`);
    const url = new URL(this.baseUrl);
    Object.entries({
      module: "account", action, address: normalized,
      startblock: options.startBlock || 0, endblock: options.endBlock || 9999999999,
      page: options.page || 1, offset: options.pageSize || 1000, sort: options.sort || "desc",
      apikey: this.apiKey,
    }).forEach(([key, value]) => url.searchParams.set(key, String(value)));
    if (action === "tokentx" && options.tokenAddress) {
      const tokenAddress = normalizeAddress(options.tokenAddress);
      if (!tokenAddress) throw new TypeError(`${this.name} requires a valid token address`);
      url.searchParams.set("contractaddress", tokenAddress);
    }
    if (this.includeChainId) url.searchParams.set("chainid", this.chainId);
    const payload = await this.request(url);
    const rows = Array.isArray(payload.result) ? payload.result : [];
    return createProviderResult({
      provider: this.name,
      capability,
      records: rows.map((row) => normalizeEtherscanRow(row, action)).filter(Boolean),
      checkpoint: rows.length ? { page: Number(options.page || 1) + 1, endBlock: options.endBlock || null } : null,
      coverage: coverageFromRows(rows, rows.length < Number(options.pageSize || 1000)),
      diagnostics: { providerStatus: payload.status, providerMessage: payload.message },
    });
  }
}

function normalizeEtherscanRow(row, action) {
  const txHash = normalizeHash(row.hash);
  const fromAddress = normalizeAddress(row.from);
  const toAddress = normalizeAddress(row.to);
  const occurredAt = normalizeTimestamp(row.timeStamp);
  if (!txHash || !fromAddress || !toAddress || !occurredAt) return null;
  return {
    providerRecordId: action === "tokentx" ? `${txHash}:${row.logIndex}` : txHash,
    chainId: 43114,
    txHash,
    logIndex: action === "tokentx" ? Number(row.logIndex) : null,
    blockNumber: Number(row.blockNumber),
    occurredAt,
    fromAddress,
    toAddress,
    rawValue: normalizeInteger(row.value),
    tokenAddress: action === "tokentx" ? normalizeAddress(row.contractAddress) : null,
    tokenSymbol: action === "tokentx" ? String(row.tokenSymbol || "").toUpperCase() : "AVAX",
    tokenDecimals: action === "tokentx" ? Number(row.tokenDecimal || 0) : 18,
    status: row.isError === "1" ? "failed" : "success",
  };
}

function coverageFromRows(rows, exhausted) {
  const timestamps = rows.map((row) => normalizeTimestamp(row.timeStamp)).filter(Boolean).sort();
  return { complete: exhausted, oldestTimestamp: timestamps[0] || null, newestTimestamp: timestamps.at(-1) || null };
}

module.exports = { EtherscanCompatibleAdapter, normalizeEtherscanRow };
