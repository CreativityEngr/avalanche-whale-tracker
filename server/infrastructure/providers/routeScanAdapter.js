const { EtherscanCompatibleAdapter } = require("./etherscanAdapter");

class RouteScanAdapter extends EtherscanCompatibleAdapter {
  constructor(options = {}) {
    super({
      ...options,
      name: "routescan",
      capabilities: ["historical-native", "historical-token"],
      baseUrl: options.baseUrl || "https://api.routescan.io/v2/network/mainnet/evm/43114/etherscan/api",
    });
  }
}

module.exports = { RouteScanAdapter };
