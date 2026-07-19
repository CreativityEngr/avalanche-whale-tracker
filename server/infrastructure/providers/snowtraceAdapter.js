const { EtherscanCompatibleAdapter } = require("./etherscanAdapter");

class SnowtraceAdapter extends EtherscanCompatibleAdapter {
  constructor(options = {}) {
    super({
      ...options,
      name: "snowtrace",
      includeChainId: true,
      capabilities: ["historical-native", "historical-token"],
      baseUrl: options.baseUrl || "https://api.etherscan.io/v2/api",
    });
  }
}

module.exports = { SnowtraceAdapter };
