const crypto = require("node:crypto");
const { createCanonicalEvent } = require("../../domain/events/canonicalEvent");

function decimalAmount(rawValue, decimals) {
  const raw = String(rawValue ?? "0");
  const places = Number(decimals || 0);
  if (!/^\d+$/.test(raw) || !Number.isInteger(places) || places < 0) {
    throw new TypeError("Raw value and decimals must be non-negative integers");
  }
  if (!places) return raw;
  const padded = raw.padStart(places + 1, "0");
  const whole = padded.slice(0, -places);
  const fraction = padded.slice(-places).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

function checksum(value) {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

class EventNormalizationService {
  normalizeProviderResult(result) {
    if (!result?.provider || !Array.isArray(result.records)) {
      throw new TypeError("A normalized provider result is required");
    }
    const events = [];
    const providerEventIds = {};
    const checksums = {};
    const rejected = [];

    for (const record of result.records) {
      try {
        if (record.status && record.status !== "success") continue;
        const assetType = record.tokenAddress ? "erc20" : "native";
        const event = createCanonicalEvent({
          chainId: record.chainId || 43114,
          txHash: record.txHash,
          logIndex: assetType === "erc20" ? record.logIndex : null,
          blockNumber: record.blockNumber,
          occurredAt: record.occurredAt,
          fromAddress: record.fromAddress,
          toAddress: record.toAddress,
          assetType,
          assetAddress: record.tokenAddress,
          assetSymbol: assetType === "native" ? "AVAX" : record.tokenSymbol,
          rawAmount: record.rawValue,
          decimalAmount: decimalAmount(record.rawValue, assetType === "native" ? 18 : record.tokenDecimals),
          sourceProvider: result.provider,
          discoveredAt: result.observedAt,
        });
        events.push(event);
        providerEventIds[event.eventId] = record.providerRecordId || null;
        checksums[event.eventId] = checksum(record);
      } catch (error) {
        rejected.push({ providerRecordId: record.providerRecordId || null, reason: error.message });
      }
    }

    return { events, providerEventIds, checksums, rejected };
  }
}

module.exports = { EventNormalizationService, decimalAmount };
