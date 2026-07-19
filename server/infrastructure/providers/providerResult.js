function createProviderResult(input) {
  if (!input?.provider || !input?.capability || !Array.isArray(input.records)) {
    throw new TypeError("Provider results require provider, capability, and records");
  }
  return Object.freeze({
    provider: String(input.provider).toLowerCase(),
    capability: input.capability,
    records: Object.freeze(input.records),
    checkpoint: input.checkpoint || null,
    coverage: Object.freeze({
      complete: input.coverage?.complete === true,
      oldestTimestamp: input.coverage?.oldestTimestamp || null,
      newestTimestamp: input.coverage?.newestTimestamp || null,
      reason: input.coverage?.reason || null,
    }),
    rateLimited: input.rateLimited === true,
    observedAt: input.observedAt || new Date().toISOString(),
    diagnostics: Object.freeze(input.diagnostics || {}),
  });
}

function normalizeAddress(value) {
  const address = String(value || "").trim().toLowerCase();
  return /^0x[0-9a-f]{40}$/.test(address) ? address : null;
}

function normalizeHash(value) {
  const hash = String(value || "").trim().toLowerCase();
  return /^0x[0-9a-f]{64}$/.test(hash) ? hash : null;
}

function normalizeTimestamp(value) {
  const numeric = Number(value);
  const date = Number.isFinite(numeric)
    ? new Date(numeric < 1e12 ? numeric * 1000 : numeric)
    : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function normalizeInteger(value, fallback = "0") {
  const text = String(value ?? fallback).trim();
  return /^\d+$/.test(text) ? text : fallback;
}

module.exports = {
  createProviderResult,
  normalizeAddress,
  normalizeHash,
  normalizeInteger,
  normalizeTimestamp,
};
