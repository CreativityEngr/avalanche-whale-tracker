const { snowtraceApiKey, snowtraceApiUrl } = require("../config/env");
const { labeledWallets } = require("../config/walletLabels");

const LABEL_CACHE_MS = 30 * 60 * 1000;
const labelCache = new Map();
const labelInFlight = new Map();
const ROUTESCAN_BASE_URL = "https://api.routescan.io/v2/network/mainnet/evm/43114";
const EXCHANGE_ALIASES = [
  { canonical: "Binance", patterns: [/binance/i] },
  { canonical: "Bybit", patterns: [/bybit/i] },
  { canonical: "Bitget", patterns: [/bitget/i] },
  { canonical: "BingX", patterns: [/bingx/i, /bing\s*x/i] },
  { canonical: "Coinbase Prime", patterns: [/coinbase\s*prime/i] },
  { canonical: "Coinbase", patterns: [/coinbase/i] },
  { canonical: "Kraken", patterns: [/kraken/i] },
  { canonical: "KuCoin", patterns: [/kucoin/i, /ku\s*coin/i] },
  { canonical: "MEXC", patterns: [/\bmexc\b/i] },
  { canonical: "Gate.io", patterns: [/gate\.?io/i, /\bgate\b/i] },
  { canonical: "OKX", patterns: [/\bokx\b/i, /\bokex\b/i] },
  { canonical: "HTX", patterns: [/\bhtx\b/i, /huobi/i] },
  { canonical: "Upbit", patterns: [/upbit/i] },
  { canonical: "Bithumb", patterns: [/bithumb/i, /bit\s*humb/i] },
  { canonical: "Bitfinex", patterns: [/bitfinex/i] },
  { canonical: "Crypto.com", patterns: [/crypto\.com/i, /cryptocom/i] },
  { canonical: "XT", patterns: [/\bxt\b/i, /xt\.com/i] },
  { canonical: "Bitbank", patterns: [/bitbank/i] },
  { canonical: "BtcTurk", patterns: [/btcturk/i, /btc\s*turk/i] },
  { canonical: "Bitstamp", patterns: [/bitstamp/i] },
  { canonical: "Robinhood", patterns: [/robinhood/i] },
  { canonical: "Ace", patterns: [/\bace\b/i] },
];
const knownTokenContracts = new Set(
  [
    "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E",
    "0x9702230A8Ea53601f5cD2dc00fDBc13d4DF4A8c7",
    "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7",
    "0x152b9d0fdc40c096757f570a51e494bd4b943e50",
    "0x49D5c2BdFfac6CE2BFdB6640F4F80f226bc10bAB",
    "0xA7D7079b0FEaD91F3e65f86E8915Cb59c1a4C664",
    "0xd586E7F844cEa2F87f50152665BCbc2C279D8d70",
  ].map((address) => address.toLowerCase()),
);

const localAddressIndex = Object.values(labeledWallets).reduce((index, group) => {
  for (const address of group.addresses) {
    index.set(address.toLowerCase(), {
      label: group.label,
      entityType: group.type,
      source: "local",
      verified: true,
    });
  }

  return index;
}, new Map());

function fallbackIdentity(address = "") {
  return {
    address,
    label: shortAddress(address),
    entityType: "unknown_whale",
    source: "fallback",
    verified: false,
    isExchange: false,
    isInfrastructure: false,
    isSmartWallet: false,
  };
}

function shortAddress(address = "") {
  return address && address.length > 12
    ? `${address.slice(0, 6)}...${address.slice(-4)}`
    : address || "Unknown Wallet";
}

function normalizeIdentity(address, identity) {
  const label = normalizeEntityLabel(identity.label || shortAddress(address));
  const inferredType = inferEntityType(label);
  const entityType =
    !identity.entityType || identity.entityType === "unknown" || identity.entityType === "unknown_whale"
      ? inferredType
      : identity.entityType;

  return {
    address,
    label,
    entityType,
    source: identity.source || "unknown",
    verified: Boolean(identity.verified),
    isExchange: entityType === "exchange",
    isInfrastructure: ["lp_protocol", "bridge", "token", "staking"].includes(entityType),
    isSmartWallet: entityType === "smart_wallet",
  };
}

function normalizeEntityLabel(label = "") {
  const clean = label.replace(/\s+/g, " ").trim();

  if (/^wintermute\s*:/i.test(clean)) {
    return "Wintermute";
  }

  if (/^ace\s*:/i.test(clean)) {
    return "Ace";
  }

  for (const exchange of EXCHANGE_ALIASES) {
    if (exchange.patterns.some((pattern) => pattern.test(clean))) {
      return exchange.canonical;
    }
  }

  return clean;
}

function inferEntityType(label = "") {
  const normalized = label.toLowerCase();

  if (isExchangeLabel(normalized)) {
    return "exchange";
  }
  if (/(token|wrapped avax|wavax|erc20|tether|usd[tc])/i.test(label)) {
    return "token";
  }
  if (/(wintermute|jump|cumberland|gsr|amber|b2c2)/.test(normalized)) {
    return "market_maker";
  }
  if (/(avalanche foundation|foundation|treasury)/.test(normalized)) {
    return "treasury";
  }
  if (/(stargate|bridge|layerzero|wormhole)/.test(normalized)) {
    return "bridge";
  }
  if (
    /(trader joe|pangolin|pool|router|pair|lp|liquidity|uniswap|proxy|gnosissafe|gnosis safe)/.test(normalized)
  ) {
    return "lp_protocol";
  }
  return "unknown_whale";
}

function isExchangeLabel(label = "") {
  return EXCHANGE_ALIASES.some((exchange) =>
    exchange.patterns.some((pattern) => pattern.test(label)),
  );
}

function getCachedIdentity(address) {
  const cached = labelCache.get(address.toLowerCase());
  if (!cached || Date.now() > cached.expiresAt) {
    return null;
  }

  return cached.identity;
}

function setCachedIdentity(address, identity) {
  labelCache.set(address.toLowerCase(), {
    identity,
    expiresAt: Date.now() + LABEL_CACHE_MS,
  });

  return identity;
}

function resolveLocalAddressIdentity(address) {
  if (!address) {
    return null;
  }

  const normalized = address.toLowerCase();
  if (knownTokenContracts.has(normalized)) {
    return normalizeIdentity(address, {
      label: "Token Contract",
      entityType: "token",
      source: "local-token-contract",
      verified: true,
    });
  }

  const local = localAddressIndex.get(normalized);
  return local ? normalizeIdentity(address, local) : null;
}

async function resolveAddressIdentity(address, contextName = "") {
  if (!address) {
    return fallbackIdentity(address);
  }

  const normalized = address.toLowerCase();
  if (knownTokenContracts.has(normalized)) {
    return normalizeIdentity(address, {
      label: "Token Contract",
      entityType: "token",
      source: "local-token-contract",
      verified: true,
    });
  }

  const local = localAddressIndex.get(normalized);
  if (local && local.entityType !== "unknown_whale") {
    return normalizeIdentity(address, local);
  }

  const cached = getCachedIdentity(address);
  if (
    cached &&
    cached.source !== "fallback" &&
    cached.entityType !== "unknown_whale" &&
    (cached.verified || !contextName.trim())
  ) {
    return cached;
  }

  const inFlightKey = `${normalized}:${contextName.trim().toLowerCase()}`;
  if (labelInFlight.has(inFlightKey)) {
    return labelInFlight.get(inFlightKey);
  }

  const resolution = resolveAddressIdentityUncached(address, contextName, local)
    .finally(() => {
      labelInFlight.delete(inFlightKey);
    });
  labelInFlight.set(inFlightKey, resolution);
  return resolution;
}

async function resolveAddressIdentityUncached(address, contextName, local) {
  const contextual = buildContextIdentity(address, contextName);
  if (contextual) {
    return setCachedIdentity(address, contextual);
  }

  const routescan = await fetchRoutescanIdentity(address).catch(() => null);
  if (routescan) {
    return setCachedIdentity(address, routescan);
  }

  const snowtrace = await fetchSnowtraceIdentity(address).catch(() => null);
  if (snowtrace) {
    return setCachedIdentity(address, snowtrace);
  }

  if (local) {
    return setCachedIdentity(address, normalizeIdentity(address, local));
  }

  return setCachedIdentity(address, fallbackIdentity(address));
}

function buildContextIdentity(address, contextName = "") {
  const clean = contextName.trim();
  if (!clean) {
    return null;
  }

  return normalizeIdentity(address, {
    label: clean,
    entityType: inferEntityType(clean),
    source: "provider-context",
    verified: true,
  });
}

async function fetchSnowtraceIdentity(address) {
  if (!snowtraceApiKey) {
    return null;
  }

  const contractName = await fetchSnowtraceContractName(address);
  if (contractName) {
    return normalizeIdentity(address, {
      label: contractName,
      entityType: inferEntityType(contractName),
      source: "snowtrace",
      verified: true,
    });
  }

  return null;
}

async function fetchRoutescanIdentity(address) {
  const response = await fetch(`${ROUTESCAN_BASE_URL}/addresses/${address}`, {
    signal: AbortSignal.timeout(6500),
  });
  if (!response.ok) {
    return null;
  }

  const payload = await response.json();
  if (!payload?.name) {
    return null;
  }

  return normalizeIdentity(address, {
    label: payload.name,
    entityType: inferEntityType(payload.name),
    source: "routescan",
    verified: true,
  });
}

async function fetchSnowtraceContractName(address) {
  const url = new URL(snowtraceApiUrl);
  url.searchParams.set("module", "contract");
  url.searchParams.set("action", "getsourcecode");
  url.searchParams.set("address", address);
  url.searchParams.set("apikey", snowtraceApiKey);

  const response = await fetch(url, {
    signal: AbortSignal.timeout(6500),
  });
  if (!response.ok) {
    return "";
  }

  const payload = await response.json();
  const result = Array.isArray(payload.result) ? payload.result[0] : null;
  const contractName = result?.ContractName || "";

  return contractName && contractName !== "Contract" ? contractName : "";
}

module.exports = {
  resolveAddressIdentity,
  inferEntityType,
  shortAddress,
  normalizeEntityLabel,
  resolveLocalAddressIdentity,
};
