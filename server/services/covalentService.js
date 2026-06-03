const { covalentApiKey } = require("../config/env");

async function enrichWithCovalent() {
  if (!covalentApiKey) {
    return {
      source: "covalent",
      enabled: false,
      labels: {},
    };
  }

  return {
    source: "covalent",
    enabled: true,
    labels: {},
  };
}

module.exports = { enrichWithCovalent };
