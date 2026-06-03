const { labeledWallets } = require("../config/walletLabels");

const addressIndex = Object.values(labeledWallets).reduce((index, group) => {
  for (const address of group.addresses) {
    index[address.toLowerCase()] = {
      label: group.label,
      type: group.type,
    };
  }

  return index;
}, {});

function getWalletLabel(address) {
  if (!address) {
    return {
      label: "Unknown Wallet",
      type: "unknown",
      isExchange: false,
      isSmartWallet: false,
    };
  }

  const match = addressIndex[address.toLowerCase()];
  if (match) {
    return {
      ...match,
      isExchange: match.type === "exchange",
      isSmartWallet: match.type === "smart_wallet",
    };
  }

  return {
    label: "Unknown Wallet",
    type: "unknown",
    isExchange: false,
    isSmartWallet: false,
  };
}

function inferSmartWallet(address, whaleTransactions) {
  if (!address) {
    return getWalletLabel(address);
  }

  const currentLabel = getWalletLabel(address);
  if (currentLabel.type !== "unknown") {
    return currentLabel;
  }

  const activityCount = whaleTransactions.filter(
    (tx) =>
      tx.from?.toLowerCase() === address.toLowerCase() ||
      tx.to?.toLowerCase() === address.toLowerCase(),
  ).length;

  if (activityCount >= 2) {
    return {
      label: "Smart Wallet",
      type: "smart_wallet",
      isExchange: false,
      isSmartWallet: true,
    };
  }

  return currentLabel;
}

module.exports = { getWalletLabel, inferSmartWallet };
