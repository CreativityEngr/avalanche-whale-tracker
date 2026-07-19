const SUPPORTED_ASSET_TYPES = new Set(["native", "erc20"]);

function normalizeHex(value, fieldName) {
  const normalized = String(value || "").trim().toLowerCase();
  if (!/^0x[0-9a-f]+$/.test(normalized)) {
    throw new TypeError(`${fieldName} must be a hexadecimal value`);
  }
  return normalized;
}

function normalizeAddress(value, fieldName) {
  const normalized = normalizeHex(value, fieldName);
  if (normalized.length !== 42) {
    throw new TypeError(`${fieldName} must be a 20-byte address`);
  }
  return normalized;
}

function normalizeAmount(value, fieldName) {
  const normalized = String(value ?? "").trim();
  if (!/^\d+(\.\d+)?$/.test(normalized)) {
    throw new TypeError(`${fieldName} must be a non-negative decimal string`);
  }
  return normalized;
}

function buildCanonicalEventId({ chainId, txHash, logIndex, assetType }) {
  const suffix = assetType === "native" ? "native" : String(logIndex);
  return `${chainId}:${normalizeHex(txHash, "txHash")}:${suffix}`;
}

function createCanonicalEvent(input) {
  const chainId = Number(input.chainId ?? 43114);
  const assetType = String(input.assetType || "").toLowerCase();
  if (!Number.isInteger(chainId) || chainId <= 0) {
    throw new TypeError("chainId must be a positive integer");
  }
  if (!SUPPORTED_ASSET_TYPES.has(assetType)) {
    throw new TypeError(`Unsupported asset type: ${assetType}`);
  }

  const occurredAt = new Date(input.occurredAt);
  if (Number.isNaN(occurredAt.getTime())) {
    throw new TypeError("occurredAt must be a valid timestamp");
  }
  const blockNumber = Number(input.blockNumber);
  if (!Number.isSafeInteger(blockNumber) || blockNumber < 0) {
    throw new TypeError("blockNumber must be a non-negative safe integer");
  }

  const txHash = normalizeHex(input.txHash, "txHash");
  const logIndex = assetType === "native" ? null : Number(input.logIndex);
  if (assetType === "erc20" && (!Number.isInteger(logIndex) || logIndex < 0)) {
    throw new TypeError("ERC-20 events require a non-negative logIndex");
  }

  return Object.freeze({
    eventId: input.eventId || buildCanonicalEventId({ chainId, txHash, logIndex, assetType }),
    chainId,
    txHash,
    logIndex,
    blockNumber,
    occurredAt: occurredAt.toISOString(),
    fromAddress: normalizeAddress(input.fromAddress, "fromAddress"),
    toAddress: normalizeAddress(input.toAddress, "toAddress"),
    assetType,
    assetAddress: assetType === "native" ? null : normalizeAddress(input.assetAddress, "assetAddress"),
    assetSymbol: String(input.assetSymbol || "").trim().toUpperCase(),
    rawAmount: normalizeAmount(input.rawAmount, "rawAmount"),
    decimalAmount: normalizeAmount(input.decimalAmount, "decimalAmount"),
    sourceProvider: String(input.sourceProvider || "").trim().toLowerCase(),
    discoveredAt: new Date(input.discoveredAt || Date.now()).toISOString(),
  });
}

module.exports = {
  buildCanonicalEventId,
  createCanonicalEvent,
};
