function assertIntelligenceResponse(payload) {
  if (!payload || payload.success !== true) {
    throw new TypeError("Intelligence response must be successful");
  }
  if (!["24h", "7d", "30d"].includes(payload.timeframe)) {
    throw new TypeError("Intelligence response has an invalid timeframe");
  }
  for (const field of ["whales", "highValueActivity", "topAvaxHolders", "nativeAvaxWhales"]) {
    if (!Array.isArray(payload[field])) {
      throw new TypeError(`Intelligence response is missing ${field}`);
    }
  }
  return payload;
}

module.exports = { assertIntelligenceResponse };
