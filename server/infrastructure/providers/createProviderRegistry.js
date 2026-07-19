const { ProviderAdapterRegistry } = require("./providerAdapterRegistry");
const { GlacierAdapter } = require("./glacierAdapter");
const { SnowtraceAdapter } = require("./snowtraceAdapter");
const { RouteScanAdapter } = require("./routeScanAdapter");
const { DexScreenerAdapter } = require("./dexScreenerAdapter");

function createProviderRegistry(options = {}) {
  return new ProviderAdapterRegistry()
    .register(new GlacierAdapter(options.glacier))
    .register(new SnowtraceAdapter(options.snowtrace))
    .register(new RouteScanAdapter(options.routescan))
    .register(new DexScreenerAdapter(options.dexscreener));
}

module.exports = { createProviderRegistry };
