function parsePositiveInteger(value, fallback, name) {
  const parsed = Number(value ?? fallback);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new TypeError(`${name} must be a positive integer`);
  }
  return parsed;
}

function loadRuntimeConfig(env = process.env) {
  return Object.freeze({
    nodeEnv: env.NODE_ENV || "development",
    port: parsePositiveInteger(env.PORT, 3000, "PORT"),
    databaseUrl: env.DATABASE_URL || null,
    databasePoolMax: parsePositiveInteger(env.DATABASE_POOL_MAX, 10, "DATABASE_POOL_MAX"),
    databaseConnectionTimeoutMs: parsePositiveInteger(
      env.DATABASE_CONNECTION_TIMEOUT_MS,
      20000,
      "DATABASE_CONNECTION_TIMEOUT_MS",
    ),
    glacierApiKey: env.GLACIER_API_KEY || null,
    snowtraceApiKey: env.SNOWTRACE_API_KEY || null,
    routeScanApiKey: env.ROUTESCAN_API_KEY || null,
    whaleThresholdUsd: parsePositiveInteger(env.WHALE_THRESHOLD_USD, 50000, "WHALE_THRESHOLD_USD"),
  });
}

module.exports = { loadRuntimeConfig };
