require("dotenv").config({ quiet: true });

const DEFAULT_WHALE_THRESHOLD_USD = 50000;

module.exports = {
  port: process.env.PORT || 3000,
  glacierBaseUrl:
    process.env.GLACIER_BASE_URL || "https://data-api.avax.network/v1",
  glacierApiKey: process.env.GLACIER_API_KEY || "",
  snowtraceApiKey: process.env.SNOWTRACE_API_KEY || "",
  snowtraceApiUrl: process.env.SNOWTRACE_API_URL || "https://api.snowtrace.io/api",
  covalentApiKey: process.env.COVALENT_API_KEY || "",
  dexscreenerBaseUrl:
    process.env.DEXSCREENER_BASE_URL || "https://api.dexscreener.com/latest/dex",
  chainId: process.env.AVALANCHE_CHAIN_ID || "43114",
  wavaxAddress:
    process.env.WAVAX_ADDRESS || "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7",
  whaleThresholdUsd: Number(
    process.env.WHALE_THRESHOLD_USD || DEFAULT_WHALE_THRESHOLD_USD,
  ),
  whaleThresholdPresets: [50000, 100000, 250000, 1000000],
  whaleCacheMs: Number(process.env.WHALE_CACHE_MS || 30000),
  whaleScanPages: Number(process.env.WHALE_SCAN_PAGES || 40),
};
