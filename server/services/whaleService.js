const fs = require("fs");
const path = require("path");
const {
  snowtraceApiKey,
  snowtraceApiUrl,
  whaleCacheMs,
  whaleThresholdUsd,
  wavaxAddress,
} = require("../config/env");
const {
  fetchLatestTransactions,
  fetchAddressTransactions,
  isContractAddress,
  fetchTokenTransfers,
  fetchWalletAvaxBalance,
} = require("./glacierService");
const { enrichWithCovalent } = require("./covalentService");
const { getAvaxPriceUsd } = require("./priceService");
const { getWalletLabel, inferSmartWallet } = require("./labelingService");
const { labeledWallets } = require("../config/walletLabels");
const {
  resolveAddressIdentity,
  normalizeEntityLabel,
  inferEntityType,
} = require("./addressLabelService");

const AVAX_DECIMALS = 18;
const MIN_FEED_ENTRIES = 6;
const FEED_STREAM_LIMIT = MIN_FEED_ENTRIES * 2;
const MIN_WHALE_REGISTRY_USD = 20000;
const MIN_SPOTLIGHT_HOLDINGS_USD = 100000;
const MIN_HOLDER_BALANCE_USD = 100000;
const MIN_STABLECOIN_FEED_USD = 500000;
const THIRTY_DAY_FEED_MIN_AGE_DAYS = 8;
const FEED_DENSITY_CAPS = Object.freeze({
  stablecoin: 2,
  treasury: 2,
  exchangeMovement: 2,
});
const TOP_HOLDER_LIMIT = 50;
const NATIVE_WHALE_LIMIT = 10;
const INFRASTRUCTURE_ENTITY_TYPES = new Set([
  "bridge",
  "lp_protocol",
  "protocol",
  "router",
  "staking",
  "token_contract",
]);
const TOP_HOLDER_CACHE_MS = 10 * 60 * 1000;
const ROUTESCAN_TOP_HOLDER_CACHE_MS = 10 * 60 * 1000;
const ROUTESCAN_BASE_URL = "https://api.routescan.io/v2/network/mainnet/evm/43114";
const HIGH_VALUE_ACTIVITY_WINDOW_MS = 24 * 60 * 60 * 1000;
const HIGH_VALUE_ACTIVITY_CACHE_MS = 45 * 1000;
const HIGH_VALUE_ACTIVITY_FRESH_TARGET_MS = 15 * 60 * 1000;
const HIGH_VALUE_ACTIVITY_FALLBACK_USD = 25000;
const HIGH_VALUE_ACTIVITY_TARGET_ROWS = 18;
const ROLLING_INTELLIGENCE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const LONG_TERM_NATIVE_WINDOW_MS = 365 * 24 * 60 * 60 * 1000;
const TOP_HOLDER_TIMEOUT_COLD_MS = 7000;
const TOP_HOLDER_TIMEOUT_WARM_MS = 2500;
const NATIVE_WHALE_TIMEOUT_COLD_MS = 4000;
const NATIVE_WHALE_TIMEOUT_WARM_MS = 1500;
const HERO_HOLDER_TRANSFER_TIMEOUT_MS = 6000;
const SPOTLIGHT_PIN_MS = 10 * 60 * 1000;
const SIGNIFICANT_SCORE_IMPROVEMENT = 1.25;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const TOKEN_ASSETS = [
  {
    symbol: "USDC",
    address: "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E",
    tier: "stable",
  },
  {
    symbol: "USDT",
    address: "0x9702230A8Ea53601f5cD2dc00fDBc13d4DF4A8c7",
    tier: "stable",
  },
  {
    symbol: "WAVAX",
    address: "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7",
    tier: "core",
  },
  {
    symbol: "BTC.b",
    address: "0x152b9d0fdc40c096757f570a51e494bd4b943e50",
    tier: "bridged",
  },
  {
    symbol: "WETH.e",
    address: "0x49D5c2BdFfac6CE2BFdB6640F4F80f226bc10bAB",
    tier: "bridged",
  },
  {
    symbol: "USDC.e",
    address: "0xA7D7079b0FEaD91F3e65f86E8915Cb59c1a4C664",
    tier: "bridged",
  },
  {
    symbol: "DAI.e",
    address: "0xd586E7F844cEa2F87f50152665BCbc2C279D8d70",
    tier: "bridged",
  },
];
const TIMEFRAMES = {
  "24h": {
    label: "24H",
    windowMs: 24 * 60 * 60 * 1000,
    txPages: 12,
    transferPages: 4,
    minTokenPages: 2,
    targetCandidates: 8,
    assetLimit: 4,
    grouping: "hour",
    chartLimit: 24,
    spotlightWavaxPages: 12,
  },
  "7d": {
    label: "7D",
    windowMs: 7 * 24 * 60 * 60 * 1000,
    txPages: 18,
    transferPages: 5,
    minTokenPages: 2,
    targetCandidates: 14,
    assetLimit: 6,
    grouping: "day",
    chartLimit: 7,
    spotlightWavaxPages: 12,
  },
  "30d": {
    label: "30D",
    windowMs: 30 * 24 * 60 * 60 * 1000,
    txPages: 24,
    transferPages: 6,
    minTokenPages: 3,
    targetCandidates: 24,
    assetLimit: TOKEN_ASSETS.length,
    grouping: "multi-day",
    chartLimit: 10,
    spotlightWavaxPages: 14,
  },
};
const TOKEN_CONTRACT_ADDRESSES = new Set(
  TOKEN_ASSETS.map((asset) => asset.address.toLowerCase()),
);
const NATIVE_WHALE_BLOCKED_ADDRESSES = new Set(
  Object.values(labeledWallets).flatMap((group) =>
    ["unknown_whale", "smart_wallet"].includes(group.type)
      ? []
      : group.addresses.map((address) => address.toLowerCase()),
  ),
);
const KNOWN_INFRASTRUCTURE_ADDRESSES = new Set([
  ZERO_ADDRESS,
  "0x000000000000000000000000000000000000dead",
  "0x0100000000000000000000000000000000000000",
].map((address) => address.toLowerCase()));
const timeframeCache = new Map();
const refreshingTimeframes = new Map();
const movementSummaryFloorCache = new Map();
const spotlightCache = new Map();
let topHolderCache = {
  refreshAfter: 0,
  holders: [],
};
let nativeWhaleCache = {
  refreshAfter: 0,
  holders: [],
};
let rollingAvaxTransferCache = {
  expiresAt: 0,
  transfers: [],
};
let highValueActivityCache = {
  expiresAt: 0,
  activity: [],
  refreshing: null,
};
const exchangeLinkedIdentityCache = new Map();
const contractIdentityCache = new Map();
const holderActivityCache = new Map();
const whaleRegistryCache = new Map();
const heroAssetTransferCache = new Map();
const heroNativeTransferCache = new Map();
let routescanTopHolderCache = {
  expiresAt: 0,
  candidates: [],
};
const HOLDER_ACTIVITY_CACHE_MS = 2 * 60 * 1000;
const WHALE_REGISTRY_CACHE_MS = 10 * 60 * 1000;
const EXCHANGE_LINKED_IDENTITY_CACHE_MS = 30 * 60 * 1000;
const CONTRACT_IDENTITY_CACHE_MS = 30 * 60 * 1000;
const HERO_ASSET_TRANSFER_CACHE_MS = 2 * 60 * 1000;
const MOVEMENT_SUMMARY_FLOOR_TTL_MS = {
  "24h": 60 * 60 * 1000,
  "7d": 2 * 60 * 60 * 1000,
  "30d": 4 * 60 * 60 * 1000,
};
const MOVEMENT_SUMMARY_FLOOR_CACHE_FILE = path.join(
  __dirname,
  "..",
  ".cache",
  "movement-summary-floors.json",
);
const MAX_WHALE_REGISTRY_VERIFICATIONS = 36;
const WHALE_REGISTRY_CONCURRENCY = 6;
const PROVIDER_TIMEOUT_MS = 6500;
const ROLLING_AVAX_DISCOVERY_TIMEOUT_MS = 2500;
const IDENTITY_ENRICH_TIMEOUT_MS = 2500;
const DISCOVERY_RESPONSE_BUDGET_MS = {
  "24h": 9000,
  "7d": 11000,
  "30d": 13000,
};

hydrateMovementSummaryFloorCache();

function resolveTimeframe(timeframe = "24h") {
  const normalized = String(timeframe).toLowerCase();
  return TIMEFRAMES[normalized] ? normalized : "24h";
}

async function withTimeout(promise, timeoutMs, fallbackValue) {
  let timeoutId;
  try {
    return await Promise.race([
      promise,
      new Promise((resolve) => {
        timeoutId = setTimeout(() => resolve(fallbackValue), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timeoutId);
  }
}

function getDiscoveryResponseBudgetMs(timeframe) {
  return DISCOVERY_RESPONSE_BUDGET_MS[timeframe] || DISCOVERY_RESPONSE_BUDGET_MS["24h"];
}

function createDiscoveryTimeoutResults() {
  return [
    { status: "fulfilled", value: [] },
    {
      status: "fulfilled",
      value: {
        transfers: [],
        warnings: ["discovery: response budget exceeded"],
      },
    },
    { status: "fulfilled", value: [] },
    { status: "fulfilled", value: rollingAvaxTransferCache.transfers || [] },
  ];
}

async function mapWithConcurrency(items, limit, mapper) {
  const results = [];
  let index = 0;

  async function worker() {
    while (index < items.length) {
      const currentIndex = index;
      index += 1;
      results[currentIndex] = await mapper(items[currentIndex], currentIndex);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => worker()),
  );

  return results;
}

function toAvax(value) {
  if (!value) {
    return 0;
  }

  return Number(value) / 10 ** AVAX_DECIMALS;
}

function normalizeTransaction(tx, avaxPriceUsd) {
  const nativeTx = tx.nativeTransaction || tx;
  const amount = toAvax(nativeTx.value);
  const usdValue = Number.isFinite(avaxPriceUsd) ? amount * avaxPriceUsd : 0;

  return {
    hash: nativeTx.txHash,
    from: nativeTx.from?.address || nativeTx.from || "",
    to: nativeTx.to?.address || nativeTx.to || "",
    fromEntity: nativeTx.from?.name || "",
    toEntity: nativeTx.to?.name || "",
    amount,
    usdValue,
    timestamp: new Date(
      nativeTx.blockTimestampMilliseconds ||
        Number(nativeTx.blockTimestamp) * 1000 ||
        Date.now(),
    ).toISOString(),
    method: nativeTx.method?.methodName || "native transfer",
    asset: "AVAX",
    source: "glacier-transactions",
  };
}

function normalizeTokenTransfer(transfer, avaxPriceUsd) {
  const decimals = transfer.erc20Token?.decimals || AVAX_DECIMALS;
  const amount = Number(transfer.value || 0) / 10 ** decimals;
  const tokenPrice = Number(transfer.erc20Token?.price?.value);
  const symbol = transfer.erc20Token?.symbol || "TOKEN";
  const stableFallback = ["USDC", "USDT", "DAI", "USDC.e", "DAI.e"].includes(symbol)
    ? 1
    : Number.isFinite(avaxPriceUsd) ? avaxPriceUsd : 0;
  const usdValue = amount * (Number.isFinite(tokenPrice) && tokenPrice > 0 ? tokenPrice : stableFallback);

  return {
    hash: transfer.txHash,
    from: transfer.from?.address || transfer.from || "",
    to: transfer.to?.address || transfer.to || "",
    fromEntity: transfer.from?.name || "",
    toEntity: transfer.to?.name || "",
    amount,
    usdValue,
    timestamp: new Date(
      transfer.blockTimestampMilliseconds ||
        Number(transfer.blockTimestamp) * 1000 ||
        Date.now(),
    ).toISOString(),
    method: "token transfer",
    asset: symbol,
    source: "glacier-token-transfers",
  };
}

function classifyWhaleTransfer(transfer, whaleTransfers) {
  if (isZeroAddress(transfer.from) || isZeroAddress(transfer.to)) {
    return "Treasury Movement";
  }

  const fromLabel = getTransferLabel(transfer.from, transfer.fromEntity, whaleTransfers);
  const toLabel = getTransferLabel(transfer.to, transfer.toEntity, whaleTransfers);
  const fromRole = getBehaviorRole(transfer, "from", fromLabel);
  const toRole = getBehaviorRole(transfer, "to", toLabel);

  if (fromLabel.isInfrastructure || toLabel.isInfrastructure) {
    return "Treasury Movement";
  }

  if (fromRole === "treasury" || toRole === "treasury") {
    return "Treasury Movement";
  }

  if (isStableAsset(transfer.asset)) {
    if (fromRole === "exchange" || toRole === "exchange") {
      return "Exchange Movement";
    }

    if (fromRole === "whale" && toRole === "whale") {
      return "Stablecoin Transfer";
    }

    return "Stablecoin Transfer";
  }

  if (fromRole === "exchange" && toRole === "exchange") {
    return "Exchange Movement";
  }

  if (fromRole === "market_maker" || toRole === "market_maker") {
    if (fromRole === "exchange" || toRole === "exchange") {
      return "Exchange Movement";
    }

    return "Whale Transfer";
  }

  if (isAvaxAsset(transfer.asset) && fromRole === "exchange" && toRole === "whale") {
    return "Accumulation";
  }

  if (isAvaxAsset(transfer.asset) && fromRole === "whale" && toRole === "exchange") {
    return "Distribution";
  }

  if (fromRole === "whale" && toRole === "whale") {
    return "Whale Transfer";
  }

  if (fromRole === "exchange" || toRole === "exchange") {
    return "Exchange Movement";
  }

  if (isBridgedAsset(transfer.asset)) {
    return "Liquidity Movement";
  }

  return "Whale Transfer";
}

function getBehaviorRole(transfer, side, label) {
  const qualifiedWhale = transfer.whaleQualification?.[side];
  const identity = side === "from" ? transfer.fromIdentity : transfer.toIdentity;
  const identityRole = getIdentityBehaviorRole(identity);
  if (identityRole) {
    return identityRole;
  }

  if (label?.type === "treasury") {
    return "treasury";
  }

  if (label?.isExchange || qualifiedWhale?.isExchange || qualifiedWhale?.entityType === "exchange") {
    return "exchange";
  }

  if (label?.type === "market_maker" || qualifiedWhale?.entityType === "market_maker") {
    return "market_maker";
  }

  if (qualifiedWhale) {
    return "whale";
  }

  return "unknown";
}

function getIdentityBehaviorRole(identity = null) {
  if (!identity) {
    return "";
  }

  if (identity.entityType === "treasury") {
    return "treasury";
  }

  if (identity.isExchange || identity.entityType === "exchange") {
    return "exchange";
  }

  if (identity.entityType === "market_maker") {
    return "market_maker";
  }

  return "";
}

function isKnownExchangeLabel(label) {
  return Boolean(label?.isExchange);
}

function isAccumulationTransfer(type) {
  return type === "Accumulation" || type === "Smart Accumulation";
}

function isDistributionTransfer(type) {
  return type === "Distribution" || type === "Distribution Pressure";
}

function getTransferLabel(address, entityName, whaleTransfers) {
  const transfer = whaleTransfers.find(
    (item) =>
      item.from?.toLowerCase() === address?.toLowerCase() ||
      item.to?.toLowerCase() === address?.toLowerCase(),
  );
  const identity =
    transfer?.from?.toLowerCase() === address?.toLowerCase()
      ? transfer?.fromIdentity
      : transfer?.to?.toLowerCase() === address?.toLowerCase()
        ? transfer?.toIdentity
        : null;

  if (identity) {
    return {
      label: identity.label,
      type: identity.entityType,
      isExchange: identity.isExchange,
      isSmartWallet: identity.isSmartWallet,
      isInfrastructure: identity.isInfrastructure,
    };
  }

  const currentLabel = getWalletLabel(address);
  if (currentLabel.type !== "unknown") {
    return currentLabel;
  }

  const entityLabel = getKnownEntityLabel(entityName);
  if (entityLabel) {
    return entityLabel;
  }

  return inferSmartWallet(address, whaleTransfers);
}

function getKnownEntityLabel(entityName = "") {
  const label = normalizeEntityLabel(entityName || "");
  const entityType = inferEntityType(label);

  return entityType === "exchange"
    ? {
        label,
        type: "exchange",
        isExchange: true,
        isSmartWallet: false,
      }
    : null;
}

function getWalletActivity(transfer, whaleTransfers) {
  return whaleTransfers.reduce(
    (activity, item) => {
      if (item.from?.toLowerCase() === transfer.from.toLowerCase()) {
        activity.fromCount += 1;
        activity.netFrom -= item.usdValue;
      }

      if (item.to?.toLowerCase() === transfer.to.toLowerCase()) {
        activity.toCount += 1;
        activity.netTo += item.usdValue;
      }

      return activity;
    },
    { fromCount: 0, toCount: 0, netFrom: 0, netTo: 0 },
  );
}

function buildLabel(transfer, whaleTransfers) {
  const behavior = transfer.type || classifyWhaleTransfer(transfer, whaleTransfers);
  const fromLabel = getTransferLabel(transfer.from, transfer.fromEntity, whaleTransfers);
  const toLabel = getTransferLabel(transfer.to, transfer.toEntity, whaleTransfers);

  if (behavior === "Accumulation" || behavior === "Smart Accumulation") {
    return "Exchange Withdrawal";
  }

  if (behavior === "Distribution" || behavior === "Distribution Pressure") {
    return "Exchange Deposit";
  }

  if (behavior === "Exchange Routing") {
    return "Exchange Movement";
  }

  if (behavior === "Exchange Movement") {
    return "Exchange Movement";
  }

  if (behavior === "Stablecoin Transfer") {
    return "Stablecoin Transfer";
  }

  if (behavior === "Liquidity Movement" || behavior === "Bridged Asset Flow") {
    return "Liquidity Movement";
  }

  if (behavior === "Whale Rotation" || behavior === "Whale Transfer") {
    return "Whale Transfer";
  }

  if (
    behavior === "Treasury Movement" ||
    fromLabel.type === "treasury" ||
    toLabel.type === "treasury"
  ) {
    return "Treasury Rotation";
  }

  if (behavior === "Smart Wallet Transfer") {
    return "Smart Wallet Transfer";
  }

  return "Whale Transfer";
}

function isZeroAddress(address = "") {
  return address.toLowerCase() === ZERO_ADDRESS;
}

function isBlockedSpotlightAddress(address = "") {
  const normalized = address.toLowerCase();
  return (
    !normalized ||
    normalized === ZERO_ADDRESS ||
    TOKEN_CONTRACT_ADDRESSES.has(normalized) ||
    KNOWN_INFRASTRUCTURE_ADDRESSES.has(normalized)
  );
}

function isStableAsset(asset = "") {
  return ["USDC", "USDT", "DAI", "USDC.e", "DAI.e"].includes(asset);
}

function isAvaxAsset(asset = "") {
  return ["AVAX", "WAVAX"].includes(asset);
}

function isBridgedAsset(asset = "") {
  return ["BTC.b", "WETH.e"].includes(asset);
}

function getChartKey(timestamp, config) {
  const date = new Date(timestamp);

  if (config.grouping === "hour") {
    return {
      sort: new Date(
        date.getFullYear(),
        date.getMonth(),
        date.getDate(),
        date.getHours(),
      ).getTime(),
      time: `${String(date.getHours()).padStart(2, "0")}:00`,
    };
  }

  if (config.grouping === "multi-day") {
    const bucketStart = new Date(date);
    const dayGroup = Math.floor(date.getDate() / 3) * 3 || 1;
    bucketStart.setDate(dayGroup);
    bucketStart.setHours(0, 0, 0, 0);
    return {
      sort: bucketStart.getTime(),
      time: bucketStart.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
      }),
    };
  }

  return {
    sort: new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime(),
    time: date.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    }),
  };
}

function buildChart(whales, config) {
  const buckets = new Map();

  for (const whale of whales) {
    const key = getChartKey(whale.timestamp, config);
    const bucket = buckets.get(key.sort) || {
      sort: key.sort,
      time: key.time,
      inflow: 0,
      outflow: 0,
      spikes: 0,
    };

    if (isAccumulationTransfer(whale.type)) {
      bucket.inflow += whale.usdValue / 1000000;
    } else if (isDistributionTransfer(whale.type)) {
      bucket.outflow += whale.usdValue / 1000000;
    } else {
      bucket.spikes += 1;
    }

    buckets.set(key.sort, bucket);
  }

  return [...buckets.values()]
    .sort((a, b) => a.sort - b.sort)
    .slice(-config.chartLimit)
    .map((bucket) => ({
      time: bucket.time,
      inflow: Number(bucket.inflow.toFixed(2)),
      outflow: Number(bucket.outflow.toFixed(2)),
      spikes: Number(bucket.spikes.toFixed(2)),
    }));
}

async function buildSpotlights(whales, timeframe, cutoffMs) {
  const freshWhales = whales.filter((whale) => {
    const timestampMs = new Date(whale.timestamp).getTime();
    return Number.isFinite(timestampMs) && timestampMs >= cutoffMs;
  });

  if (!freshWhales.length) {
    return [];
  }

  const wallets = buildWalletStats(freshWhales);
  const ranked = [...wallets.values()];
  if (!ranked.length) {
    return [];
  }

  const allowedResults = await Promise.all(
    ranked.map(async (wallet) => ({
      wallet,
      allowed: await isAllowedSpotlightWallet(wallet),
    })),
  );
  const allowedRanked = allowedResults
    .filter((result) => result.allowed)
    .map((result) => result.wallet);

  if (!allowedRanked.length) {
    return applySpotlightPersistence(timeframe, [], cutoffMs);
  }

  const balanceCandidates = allowedRanked
    .sort(
      (a, b) =>
        getWalletPreBalanceScore(b) - getWalletPreBalanceScore(a) ||
        b.volume - a.volume,
    )
    .slice(0, 45);
  const balanceResults = await Promise.all(
    balanceCandidates.map(async (wallet) => ({
      wallet: wallet.wallet,
      balance: await fetchWalletAvaxBalance(wallet.wallet).catch(() => null),
    })),
  );
  const balanceIndex = new Map(
    balanceResults.map((result) => [result.wallet.toLowerCase(), result.balance]),
  );

  for (const wallet of allowedRanked) {
    wallet.avaxBalance = balanceIndex.get(wallet.wallet.toLowerCase()) || null;
    wallet.score = scoreWallet(wallet);
    wallet.convictionLabel = getConvictionLabel(wallet);
    wallet.bias = getDirectionalBias(wallet);
  }

  const topAccumulator = pickTopAccumulator(allowedRanked);
  const smartRotation = pickSmartRotation(allowedRanked, topAccumulator);
  const mostActive = pickMostActiveWhale(allowedRanked, topAccumulator, smartRotation);

  return applySpotlightPersistence(
    timeframe,
    [topAccumulator, smartRotation, mostActive].filter(Boolean),
    cutoffMs,
  );
}

function buildWalletStats(whales) {
  const wallets = new Map();

  for (const whale of whales) {
    const timestampMs = new Date(whale.timestamp).getTime();
    const fromLabel = getTransferLabel(whale.from, whale.fromEntity, whales);
    const toLabel = getTransferLabel(whale.to, whale.toEntity, whales);

    for (const address of [whale.from, whale.to]) {
      if (isBlockedSpotlightAddress(address)) {
        continue;
      }

      const incoming = whale.to?.toLowerCase() === address.toLowerCase();
      const walletLabel = incoming ? toLabel : fromLabel;
      const current = wallets.get(address) || {
        wallet: address,
        label: walletLabel.label,
        entityType: walletLabel.type,
        isExchange: walletLabel.isExchange,
        volume: 0,
        count: 0,
        net: 0,
        avaxIn: 0,
        avaxUsdIn: 0,
        avaxInCount: 0,
        avaxOut: 0,
        avaxUsdOut: 0,
        avaxOutCount: 0,
        smartAccumulationAmount: 0,
        smartAccumulationUsd: 0,
        smartAccumulationCount: 0,
        exchangeInflowAmount: 0,
        exchangeInflowUsd: 0,
        exchangeInflowCount: 0,
        exchangeInUsd: 0,
        exchangeOutUsd: 0,
        largestUsd: 0,
        lastSeenMs: 0,
        holdings: {},
      };

      current.label = current.label !== "Unknown Wallet" ? current.label : walletLabel.label;
      current.isExchange = current.isExchange || walletLabel.isExchange;
      current.volume += whale.usdValue;
      current.count += 1;
      current.net += incoming ? whale.usdValue : -whale.usdValue;
      current.largestUsd = Math.max(current.largestUsd, whale.usdValue);
      current.lastSeenMs = Math.max(current.lastSeenMs, timestampMs || 0);
      const asset = whale.asset || "AVAX";
      current.holdings[asset] = current.holdings[asset] || {
        asset,
        amount: 0,
        usdValue: 0,
      };
      const direction = incoming ? 1 : -1;
      current.holdings[asset].amount += direction * whale.amount;
      current.holdings[asset].usdValue += direction * whale.usdValue;

      if (incoming && fromLabel.isExchange) {
        current.exchangeOutUsd += whale.usdValue;
      }

      if (!incoming && toLabel.isExchange) {
        current.exchangeInUsd += whale.usdValue;
      }

      if (isAvaxAsset(asset) && incoming) {
        current.avaxIn += whale.amount;
        current.avaxUsdIn += whale.usdValue;
        current.avaxInCount += 1;
      }
      if (isAvaxAsset(asset) && !incoming) {
        current.avaxOut += whale.amount;
        current.avaxUsdOut += whale.usdValue;
        current.avaxOutCount += 1;
      }
      if (isAvaxAsset(asset) && isAccumulationTransfer(whale.type) && incoming) {
        current.smartAccumulationAmount += whale.amount;
        current.smartAccumulationUsd += whale.usdValue;
        current.smartAccumulationCount += 1;
      }
      if (isAvaxAsset(asset) && isDistributionTransfer(whale.type) && !incoming) {
        current.exchangeInflowAmount += whale.amount;
        current.exchangeInflowUsd += whale.usdValue;
        current.exchangeInflowCount += 1;
      }
      wallets.set(address, current);
    }
  }

  return wallets;
}

async function isAllowedSpotlightWallet(wallet) {
  if (!wallet?.wallet || isBlockedSpotlightAddress(wallet.wallet)) {
    return false;
  }

  if (wallet.isExchange) {
    return true;
  }

  const isContract = await isContractAddress(wallet.wallet).catch(() => true);
  return !isContract;
}

function isSpotlightFresh(card, cutoffMs) {
  const lastSeenMs = new Date(card?.lastSeenAt || 0).getTime();
  return Number.isFinite(lastSeenMs) && lastSeenMs >= cutoffMs;
}

function hasSignificantlyStrongerWallet(nextCards, cachedCards) {
  const cachedBest = Math.max(
    0,
    ...cachedCards.map((card) => card.whaleScore?.total || 0),
  );
  const nextBest = Math.max(
    0,
    ...nextCards.map((card) => card.whaleScore?.total || 0),
  );

  return cachedBest > 0 && nextBest >= cachedBest * SIGNIFICANT_SCORE_IMPROVEMENT;
}

function applySpotlightPersistence(timeframe, nextCards, cutoffMs) {
  const cached = spotlightCache.get(timeframe);
  const now = Date.now();

  if (cached) {
    const cachedCards = cached.cards.filter((card) => isSpotlightFresh(card, cutoffMs));
    if (
      cachedCards.length &&
      now < cached.pinnedUntil &&
      !hasSignificantlyStrongerWallet(nextCards, cachedCards)
    ) {
      return cachedCards;
    }
  }

  const freshNextCards = nextCards.filter((card) => isSpotlightFresh(card, cutoffMs));
  spotlightCache.set(timeframe, {
    cards: freshNextCards,
    pinnedUntil: now + SPOTLIGHT_PIN_MS,
  });

  return freshNextCards;
}

function getWalletPreBalanceScore(wallet) {
  return (
    Math.max(0, getAvaxNetUsd(wallet)) * 1.8 +
    wallet.avaxUsdIn * 0.8 +
    wallet.volume * 0.2 +
    wallet.count * whaleThresholdUsd
  );
}

function clampScore(value, max) {
  return Math.max(0, Math.min(max, value));
}

function scoreWallet(wallet) {
  const holdingsUsd = wallet.avaxBalance?.usdValue || 0;
  const netUsd = getAvaxNetUsd(wallet);
  const ageHours = wallet.lastSeenMs
    ? (Date.now() - wallet.lastSeenMs) / (60 * 60 * 1000)
    : 720;

  const holdingsScore = clampScore(Math.log10(Math.max(1, holdingsUsd / 100000)) * 18 + 8, 25);
  const accumulationScore = clampScore(
    Math.max(0, wallet.smartAccumulationUsd || 0) / 50000 * 7 +
      wallet.smartAccumulationCount * 4,
    25,
  );
  const frequencyScore = clampScore(wallet.count * 3 + wallet.avaxInCount * 2, 15);
  const recencyScore = clampScore(15 - ageHours / 8, 15);
  const transactionSizeScore = clampScore(wallet.largestUsd / 100000 * 3, 10);
  const exchangeFlowScore = clampScore((wallet.exchangeOutUsd + wallet.exchangeInUsd) / 100000 * 3, 10);

  return {
    total: Math.round(
      holdingsScore +
        accumulationScore +
        frequencyScore +
        recencyScore +
        transactionSizeScore +
        exchangeFlowScore,
    ),
    holdingsScore: Math.round(holdingsScore),
    accumulationScore: Math.round(accumulationScore),
    frequencyScore: Math.round(frequencyScore),
    recencyScore: Math.round(recencyScore),
    transactionSizeScore: Math.round(transactionSizeScore),
    exchangeFlowScore: Math.round(exchangeFlowScore),
  };
}

function getConvictionLabel(wallet) {
  if (wallet.isExchange || wallet.exchangeInUsd + wallet.exchangeOutUsd > 0) {
    return "Exchange Flow";
  }

  if ((wallet.score?.total || 0) >= 80) {
    return "Elite Accumulator";
  }

  if (hasAccumulationSignal(wallet)) {
    return "Smart Accumulation";
  }

  if ((wallet.score?.frequencyScore || 0) >= 10) {
    return "Active Whale";
  }

  return "Passive Whale";
}

function hasAccumulationSignal(wallet) {
  const repeatedExchangeOutflow =
    wallet.smartAccumulationCount >= 2 &&
    wallet.smartAccumulationUsd >= whaleThresholdUsd * 2;

  return (
    !wallet.isExchange &&
    (wallet.avaxBalance?.usdValue || 0) >= MIN_SPOTLIGHT_HOLDINGS_USD &&
    (wallet.smartAccumulationUsd >= whaleThresholdUsd || repeatedExchangeOutflow)
  );
}

function pickTopAccumulator(wallets) {
  const preferred = wallets
    .filter(hasAccumulationSignal)
    .sort(
      (a, b) =>
        (b.score?.total || 0) - (a.score?.total || 0) ||
        getAvaxNetUsd(b) - getAvaxNetUsd(a),
    )[0];

  return preferred
    ? buildSpotlightCard(
        preferred,
        "Top Accumulator",
        getAvaxAccumulatorValue(preferred),
        "Exchange outflow accumulation",
      )
    : null;
}

function pickSmartRotation(wallets, ...usedCards) {
  const used = new Set(
    usedCards.filter(Boolean).map((card) => card.wallet.toLowerCase()),
  );
  const wallet = wallets
    .filter((candidate) => {
      const flow = candidate.avaxUsdIn + candidate.avaxUsdOut;
      return (
        !used.has(candidate.wallet.toLowerCase()) &&
        !candidate.isExchange &&
        isQualifiedWhaleWallet(candidate) &&
        flow >= whaleThresholdUsd &&
        (candidate.smartAccumulationUsd > 0 || candidate.exchangeInflowUsd > 0)
      );
    })
    .sort(
      (a, b) =>
        Math.abs(getAvaxNetUsd(b)) - Math.abs(getAvaxNetUsd(a)) ||
        (b.score?.total || 0) - (a.score?.total || 0),
    )[0];

  return wallet
    ? buildSpotlightCard(wallet, "Smart Rotation", getRotationValue(wallet), getDirectionalBias(wallet))
    : null;
}

function pickMostActiveWhale(wallets, ...usedCards) {
  const used = new Set(
    usedCards.filter(Boolean).map((card) => card.wallet.toLowerCase()),
  );
  const wallet = wallets
    .filter(
      (candidate) =>
        !used.has(candidate.wallet.toLowerCase()) &&
        !candidate.isExchange &&
        isQualifiedWhaleWallet(candidate),
    )
    .sort(
      (a, b) =>
        b.count - a.count ||
        (b.score?.total || 0) - (a.score?.total || 0) ||
        b.volume - a.volume,
    )[0];

  return wallet
    ? buildSpotlightCard(wallet, "Most Active Whale", `${wallet.count} tx`, `Score ${wallet.score.total}`)
    : null;
}

function isQualifiedWhaleWallet(wallet) {
  return (
    !wallet.isExchange &&
    (wallet.avaxBalance?.usdValue || 0) >= MIN_SPOTLIGHT_HOLDINGS_USD
  );
}

function buildSpotlightCard(wallet, title, value, context) {
  return {
    title,
    wallet: wallet.wallet,
    walletLabel: wallet.label,
    value,
    txCount: wallet.count,
    lastSeenAt: wallet.lastSeenMs ? new Date(wallet.lastSeenMs).toISOString() : null,
    holdings: getAvaxHolding(wallet),
    context,
    convictionLabel: wallet.convictionLabel,
    whaleScore: wallet.score,
    accumulation: {
      asset: "AVAX/WAVAX",
      amount: wallet.smartAccumulationAmount || 0,
      usdValue: wallet.smartAccumulationUsd || 0,
    },
    rotation: {
      inflowUsd: wallet.smartAccumulationUsd,
      outflowUsd: wallet.exchangeInflowUsd,
      bias: wallet.bias,
    },
  };
}

function getAvaxNetUsd(wallet) {
  return (wallet.avaxUsdIn || 0) - (wallet.avaxUsdOut || 0);
}

function getAvaxNetAmount(wallet) {
  return (wallet.avaxIn || 0) - (wallet.avaxOut || 0);
}

function getAvaxAccumulatorValue(wallet) {
  const amount = wallet.smartAccumulationAmount || 0;
  return `+${new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(amount)} AVAX/WAVAX`;
}

function getRotationValue(wallet) {
  const netUsd = getAvaxNetUsd(wallet);
  const flowUsd = wallet.avaxUsdIn + wallet.avaxUsdOut;

  if (Math.abs(netUsd) < whaleThresholdUsd && flowUsd > 0) {
    return `$${new Intl.NumberFormat("en-US", {
      notation: "compact",
      maximumFractionDigits: 1,
    }).format(flowUsd)} flow`;
  }

  const prefix = netUsd >= 0 ? "+" : "";
  return `${prefix}$${new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(netUsd)}`;
}

function getHoldingValue(wallet) {
  return `$${new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(wallet.avaxBalance?.usdValue || 0)}`;
}

function getDirectionalBias(wallet) {
  const netUsd = (wallet.smartAccumulationUsd || 0) - (wallet.exchangeInflowUsd || 0);
  if (netUsd > whaleThresholdUsd) {
    return "Accumulation bias";
  }
  if (netUsd < -whaleThresholdUsd) {
    return "Distribution bias";
  }
  return "Balanced rotation";
}

function getAvaxHolding(wallet) {
  const holding = wallet.avaxBalance;

  if (
    !holding ||
    holding.usdValue < MIN_SPOTLIGHT_HOLDINGS_USD ||
    holding.amount <= 0
  ) {
    return null;
  }

  return {
    asset: holding.asset,
    amount: holding.amount,
    usdValue: holding.usdValue,
  };
}

function buildAccumulationSummary(whales, timeframe, cutoffMs) {
  const accumulation = whales.filter((whale) => {
    const timestampMs = new Date(whale.timestamp).getTime();
    return (
      isAccumulationTransfer(whale.type) &&
      isAvaxAsset(whale.asset) &&
      Number.isFinite(timestampMs) &&
      timestampMs >= cutoffMs
    );
  });
  const amount = accumulation.reduce((sum, whale) => sum + whale.amount, 0);
  const usdValue = accumulation.reduce((sum, whale) => sum + whale.usdValue, 0);
  const latest = accumulation
    .map((whale) => new Date(whale.timestamp).getTime())
    .filter(Number.isFinite)
    .sort((a, b) => b - a)[0];

  return {
    timeframe,
    asset: "AVAX/WAVAX",
    amount,
    usdValue,
    count: accumulation.length,
    lastSeenAt: latest ? new Date(latest).toISOString() : null,
  };
}

function buildMovementSummary(whales, timeframe, cutoffMs, price) {
  const qualified = whales.filter((whale) => {
    const timestampMs = new Date(whale.timestamp).getTime();
    return (
      Number.isFinite(timestampMs) &&
      timestampMs >= cutoffMs &&
      whale.usdValue >= whaleThresholdUsd
    );
  });
  const usdValue = qualified.reduce((sum, whale) => sum + whale.usdValue, 0);
  const latest = qualified
    .map((whale) => new Date(whale.timestamp).getTime())
    .filter(Number.isFinite)
    .sort((a, b) => b - a)[0];
  const oldest = qualified
    .map((whale) => new Date(whale.timestamp).getTime())
    .filter(Number.isFinite)
    .sort((a, b) => a - b)[0];
  const assets = qualified.reduce((index, whale) => {
    const asset = normalizeHeroCompositionAsset(whale.asset || "AVAX");
    index[asset] = (index[asset] || 0) + whale.usdValue;
    return index;
  }, {});

  return {
    timeframe,
    usdValue,
    avaxEquivalent:
      Number.isFinite(price?.price) && price.price > 0
        ? usdValue / price.price
        : 0,
    count: qualified.length,
    assets,
    lastSeenAt: latest ? new Date(latest).toISOString() : null,
    aggregation: buildMovementWindowMetadata({
      timeframe,
      cutoffMs,
      latest,
      oldest,
      qualifiedCount: qualified.length,
      scoredCount: qualified.length,
      usdValue,
      qualifiedUsdValue: usdValue,
      assetCount: countSummaryAssets({ assets }),
      source: "fallback-movement-summary",
    }),
  };
}

function buildHeroMovementSummary(transfers, timeframe, cutoffMs, price) {
  const qualified = transfers.filter((transfer) => {
    const timestampMs = new Date(transfer.timestamp).getTime();
    return (
      Number.isFinite(timestampMs) &&
      timestampMs >= cutoffMs &&
      transfer.usdValue >= whaleThresholdUsd &&
      isHeroCompositionAsset(transfer.asset) &&
      isVerifiedWhaleTransfer(transfer)
    );
  });
  const qualifiedUsdValue = qualified.reduce(
    (sum, transfer) => sum + Number(transfer.usdValue || 0),
    0,
  );
  const pairCounts = buildTransferPairCounts(qualified);
  const scored = qualified
    .map((transfer) => ({
      transfer,
      qualityWeight:
        getHeroFlowQualityWeight(transfer, qualified, pairCounts),
    }))
    .filter((item) => item.qualityWeight > 0)
    .filter(
      (item) =>
        item.transfer.usdValue * item.qualityWeight >= whaleThresholdUsd * 0.1,
    );
  const usdValue = scored.reduce((sum, item) => sum + item.transfer.usdValue, 0);
  const latest = qualified
    .map((transfer) => new Date(transfer.timestamp).getTime())
    .filter(Number.isFinite)
    .sort((a, b) => b - a)[0];
  const oldest = scored
    .map((item) => new Date(item.transfer.timestamp).getTime())
    .filter(Number.isFinite)
    .sort((a, b) => a - b)[0];
  const assets = scored.reduce((index, item) => {
    const { transfer } = item;
    const asset = normalizeHeroCompositionAsset(transfer.asset);
    index[asset] = (index[asset] || 0) + transfer.usdValue;
    return index;
  }, {});
  const assetCount = countSummaryAssets({ assets });

  return {
    timeframe,
    usdValue,
    avaxEquivalent:
      Number.isFinite(price?.price) && price.price > 0
        ? usdValue / price.price
        : 0,
    count: scored.length,
    assets,
    lastSeenAt: latest ? new Date(latest).toISOString() : null,
    aggregation: buildMovementWindowMetadata({
      timeframe,
      cutoffMs,
      latest,
      oldest,
      qualifiedCount: qualified.length,
      scoredCount: scored.length,
      usdValue,
      qualifiedUsdValue,
      assetCount,
      source: "hero-composition",
    }),
  };
}

function buildMovementWindowMetadata({
  timeframe,
  cutoffMs,
  latest,
  oldest,
  qualifiedCount,
  scoredCount,
  usdValue,
  qualifiedUsdValue,
  assetCount,
  source,
}) {
  return {
    generationId: `${timeframe}:${latest || Date.now()}:${scoredCount}:${Math.round(usdValue)}`,
    completeness: calculateHeroAggregationCompleteness({
      usdValue,
      qualifiedUsdValue,
      qualifiedCount,
      scoredCount,
      assetCount,
    }),
    timeframe,
    windowMs: TIMEFRAMES[timeframe]?.windowMs || null,
    cutoffAt: Number.isFinite(cutoffMs) ? new Date(cutoffMs).toISOString() : null,
    builtAt: new Date().toISOString(),
    oldestIncludedAt: oldest ? new Date(oldest).toISOString() : null,
    latestIncludedAt: latest ? new Date(latest).toISOString() : null,
    qualifiedCount,
    scoredCount,
    assetCount,
    qualifiedUsdValue,
    committedUsdValue: usdValue,
    assetCoverage:
      qualifiedUsdValue > 0 ? Number((usdValue / qualifiedUsdValue).toFixed(4)) : 0,
    source,
  };
}

function calculateHeroAggregationCompleteness({
  usdValue,
  qualifiedUsdValue,
  qualifiedCount,
  scoredCount,
  assetCount,
}) {
  if (!usdValue || !scoredCount) {
    return 0;
  }

  const valueCoverage =
    qualifiedUsdValue > 0 ? Math.min(1, usdValue / qualifiedUsdValue) : 0;
  const countCoverage =
    qualifiedCount > 0 ? Math.min(1, scoredCount / qualifiedCount) : 0;
  const assetCoverage = Math.min(1, assetCount / 2);

  return Number(
    (valueCoverage * 0.5 + countCoverage * 0.3 + assetCoverage * 0.2).toFixed(4),
  );
}

function buildTransferPairCounts(transfers) {
  return transfers.reduce((counts, transfer) => {
    const key = getTransferPairKey(transfer);
    counts.set(key, (counts.get(key) || 0) + 1);
    return counts;
  }, new Map());
}

function getTransferPairKey(transfer) {
  return `${transfer.from?.toLowerCase() || ""}->${transfer.to?.toLowerCase() || ""}`;
}

function getHeroFlowQualityWeight(transfer, allTransfers, pairCounts) {
  const fromLabel = getTransferLabel(transfer.from, transfer.fromEntity, allTransfers);
  const toLabel = getTransferLabel(transfer.to, transfer.toEntity, allTransfers);
  const fromRole = getBehaviorRole(transfer, "from", fromLabel);
  const toRole = getBehaviorRole(transfer, "to", toLabel);
  const type = transfer.type || classifyWhaleTransfer(transfer, allTransfers);
  const pairCount = pairCounts.get(getTransferPairKey(transfer)) || 1;
  const normalizedAsset = normalizeHeroCompositionAsset(transfer.asset);
  const avaxAsset = normalizedAsset === "AVAX";
  const stableAsset = normalizedAsset === "USDC" || normalizedAsset === "USDT";
  const sameEntity =
    fromLabel.label &&
    toLabel.label &&
    !["Unknown Wallet", "Unknown Whale", "Smart Wallet"].includes(fromLabel.label) &&
    fromLabel.label === toLabel.label;

  if (
    isZeroAddress(transfer.from) ||
    isZeroAddress(transfer.to) ||
    fromLabel.isInfrastructure ||
    toLabel.isInfrastructure
  ) {
    return 0;
  }

  let weight = 0.25;

  if (fromRole === "exchange" && toRole === "whale") {
    weight = avaxAsset ? 1 : 0.55;
  } else if (fromRole === "whale" && toRole === "exchange") {
    weight = avaxAsset ? 1 : 0.55;
  } else if (isAccumulationTransfer(type) || isDistributionTransfer(type)) {
    weight = avaxAsset ? 1 : 0.55;
  } else if (fromRole === "whale" && toRole === "whale") {
    weight = avaxAsset ? 0.65 : 0.35;
  } else if (fromRole === "treasury" || toRole === "treasury") {
    weight = avaxAsset ? 0.55 : 0.3;
  } else if (fromRole === "exchange" && toRole === "exchange") {
    weight = avaxAsset ? 0.2 : 0.06;
  } else if (fromRole === "exchange" || toRole === "exchange") {
    weight = avaxAsset ? 0.45 : 0.2;
  } else if (type === "Bridged Asset Flow") {
    weight = 0.25;
  } else if (avaxAsset) {
    weight = 0.5;
  } else if (stableAsset) {
    weight = 0.2;
  }

  if (sameEntity) {
    weight *= 0.2;
  }

  if (pairCount >= 6) {
    weight *= 0.15;
  } else if (pairCount >= 3) {
    weight *= 0.45;
  }

  if (!avaxAsset && transfer.usdValue < whaleThresholdUsd * 2) {
    weight *= 0.65;
  }

  return Math.max(0, Math.min(1, weight));
}

function isHeroCompositionAsset(asset = "") {
  return ["AVAX", "USDT", "USDC"].includes(normalizeHeroCompositionAsset(asset));
}

function normalizeHeroCompositionAsset(asset = "") {
  const normalized = String(asset || "").trim().toUpperCase();
  if (normalized === "WAVAX") {
    return "AVAX";
  }

  if (normalized === "USDC.E" || normalized === "USDCE") {
    return "USDC";
  }

  return normalized;
}

function hydrateActivityTransfers(transfers, options = {}) {
  const { recencyFirst = false } = options;

  return transfers
    .map((tx) => ({
      ...tx,
      type: classifyWhaleTransfer(tx, transfers),
    }))
    .map((tx) => ({
      ...tx,
      label: buildLabel(tx, transfers),
      fromLabel: getTransferLabel(tx.from, tx.fromEntity, transfers).label,
      toLabel: getTransferLabel(tx.to, tx.toEntity, transfers).label,
    }))
    .map((tx, _index, allTransfers) => ({
      ...tx,
      score: scoreTransfer(tx, allTransfers),
    }))
    .sort((a, b) => {
      const timestampDelta = new Date(b.timestamp) - new Date(a.timestamp);

      if (recencyFirst) {
        return timestampDelta || b.usdValue - a.usdValue || b.score - a.score;
      }

      return (
        (b.feedSignalScore || 0) - (a.feedSignalScore || 0) ||
        b.score - a.score ||
        timestampDelta
      );
    });
}

function buildHighValueActivity(transfers, options = {}) {
  const primaryTransfers = filterHighValueActivityCandidates(
    transfers,
    whaleThresholdUsd,
  );
  const primaryActivity = hydrateActivityTransfers(primaryTransfers, options);
  const newestPrimaryAge = getNewestActivityAgeMs(primaryActivity);

  if (
    primaryActivity.length >= 8 &&
    newestPrimaryAge <= HIGH_VALUE_ACTIVITY_FRESH_TARGET_MS
  ) {
    return primaryActivity.slice(0, HIGH_VALUE_ACTIVITY_TARGET_ROWS);
  }

  const activityFloorUsd = Math.min(
    whaleThresholdUsd,
    HIGH_VALUE_ACTIVITY_FALLBACK_USD,
  );
  const adaptiveTransfers = filterHighValueActivityCandidates(
    transfers,
    activityFloorUsd,
  );

  return hydrateActivityTransfers(adaptiveTransfers, options).slice(
    0,
    HIGH_VALUE_ACTIVITY_TARGET_ROWS,
  );
}

function filterHighValueActivityCandidates(transfers, minimumUsd) {
  return transfers.filter((tx) => {
    const timestampMs = new Date(tx.timestamp).getTime();
    return (
      Number.isFinite(timestampMs) &&
      tx.usdValue >= minimumUsd &&
      !isZeroAddress(tx.from) &&
      !isZeroAddress(tx.to) &&
      !tx.fromIdentity?.isInfrastructure &&
      !tx.toIdentity?.isInfrastructure
    );
  });
}

function getNewestActivityAgeMs(activity = []) {
  const newest = activity
    .map((tx) => new Date(tx.timestamp).getTime())
    .filter(Number.isFinite)
    .sort((a, b) => b - a)[0];

  return Number.isFinite(newest) ? Date.now() - newest : Number.POSITIVE_INFINITY;
}

async function getHighValueActivityStream(currentAvaxPrice, options = {}) {
  const { waitForFresh = false } = options;

  if (Date.now() < highValueActivityCache.expiresAt && highValueActivityCache.activity.length) {
    return highValueActivityCache.activity;
  }

  if (highValueActivityCache.refreshing) {
    if (!highValueActivityCache.activity.length || waitForFresh) {
      return withTimeout(
        highValueActivityCache.refreshing,
        highValueActivityCache.activity.length ? 6500 : 12000,
        highValueActivityCache.activity,
      );
    }

    return highValueActivityCache.activity;
  }

  const refresh = refreshHighValueActivityStream(currentAvaxPrice)
    .catch((error) => {
      console.warn("High value activity refresh failed:", error.message);
      return highValueActivityCache.activity;
    })
    .finally(() => {
      highValueActivityCache.refreshing = null;
    });

  highValueActivityCache.refreshing = refresh;

  if (!highValueActivityCache.activity.length || waitForFresh) {
    return withTimeout(
      refresh,
      highValueActivityCache.activity.length ? 6500 : 12000,
      highValueActivityCache.activity,
    );
  }

  return highValueActivityCache.activity;
}

async function refreshHighValueActivityStream(currentAvaxPrice) {
  const cutoffMs = Date.now() - HIGH_VALUE_ACTIVITY_WINDOW_MS;
  const config = {
    ...TIMEFRAMES["24h"],
    txPages: 12,
    transferPages: 4,
    minTokenPages: 2,
    targetCandidates: 24,
    assetLimit: TOKEN_ASSETS.length,
    spotlightWavaxPages: 12,
  };

  const exchangeWallets = getPrioritizedExchangeScanWallets(24);
  const [transactionResult, transferResult, focusedAvaxResult, exchangeNativeResult] = await Promise.allSettled([
    fetchLatestTransactions({
      pageSize: 100,
      pageLimit: config.txPages,
      cutoffMs,
    }),
    fetchTokenAssetTransfers(config, cutoffMs, whaleThresholdUsd),
    fetchFocusedAvaxTransfers(config, cutoffMs, whaleThresholdUsd),
    fetchSnowtraceHolderNativeTransfers(
      exchangeWallets,
      cutoffMs,
      currentAvaxPrice,
      { cacheKey: "high-value-exchange-native", limit: 18 },
    ),
  ]);

  const transactions =
    transactionResult.status === "fulfilled" ? transactionResult.value : [];
  const tokenTransfers =
    transferResult.status === "fulfilled" ? transferResult.value.transfers : [];
  const focusedAvaxTransfers =
    focusedAvaxResult.status === "fulfilled" ? focusedAvaxResult.value : [];
  const exchangeNativeTransfers =
    exchangeNativeResult.status === "fulfilled" ? exchangeNativeResult.value : [];

  const normalized = dedupeTransfers([
    ...transactions.map((tx) => normalizeTransaction(tx, currentAvaxPrice)),
    ...tokenTransfers.map((transfer) => normalizeTokenTransfer(transfer, currentAvaxPrice)),
    ...focusedAvaxTransfers.map((transfer) => normalizeTokenTransfer(transfer, currentAvaxPrice)),
    ...exchangeNativeTransfers,
  ]).filter((tx) => {
    const timestampMs = new Date(tx.timestamp).getTime();
    return (
      tx.hash &&
      tx.from &&
      tx.to &&
      timestampMs >= cutoffMs &&
      tx.usdValue >= whaleThresholdUsd
    );
  });

  const identified = await enrichTransferIdentities(normalized);
  const activity = buildHighValueActivity(identified.filter(isSurfaceableTransfer), {
    recencyFirst: true,
  });

  if (activity.length) {
    highValueActivityCache = {
      activity,
      expiresAt: Date.now() + HIGH_VALUE_ACTIVITY_CACHE_MS,
      refreshing: null,
    };
    return activity;
  }

  return highValueActivityCache.activity;
}

async function getHighValueActivityIntelligence() {
  const price = await getAvaxPriceUsd();
  const highValueActivity = await getHighValueActivityStream(price.price, {
    waitForFresh: true,
  });

  return {
    success: true,
    updatedAt: new Date().toISOString(),
    price,
    thresholdUsd: whaleThresholdUsd,
    highValueActivity,
  };
}

function getPrioritizedExchangeScanWallets(limit = 24) {
  const priority = [
    "Upbit",
    "Coinbase",
    "Bybit",
    "Binance",
    "BtcTurk",
    "Kraken",
    "Ace",
    "Bitget",
    "Bithumb",
    "MEXC",
    "Bitfinex",
    "Bitbank",
    "OKX",
  ];
  const priorityIndex = new Map(priority.map((label, index) => [label.toLowerCase(), index]));

  return getConfiguredHolderCandidates()
    .filter((wallet) => wallet.isExchange)
    .sort((a, b) => {
      const aRank = priorityIndex.get(String(a.label || "").toLowerCase()) ?? 999;
      const bRank = priorityIndex.get(String(b.label || "").toLowerCase()) ?? 999;
      return aRank - bRank;
    })
    .slice(0, limit);
}

function getHeroExchangeScanLimit(timeframe = "24h") {
  if (timeframe === "30d") {
    return 16;
  }

  if (timeframe === "7d") {
    return 12;
  }

  return 0;
}

function getHeroExchangeTxOffset(timeframe = "24h") {
  if (timeframe === "30d") {
    return 1000;
  }

  if (timeframe === "7d") {
    return 1000;
  }

  return 80;
}

async function buildTopAvaxHolders(whales, price) {
  if (Date.now() < topHolderCache.refreshAfter && topHolderCache.holders.length) {
    return topHolderCache.holders;
  }

  const holderCandidates = await getHolderRegistryCandidates(whales);
  const refreshed = await resolveHolderRegistry(holderCandidates, whales, price, {
    maxHolders: TOP_HOLDER_LIMIT,
  });
  const rankedHolders = rankTopHolders(
    reconcileHolderRefresh(topHolderCache.holders, refreshed, TOP_HOLDER_LIMIT),
  );

  if (isValidHolderRefresh(rankedHolders, TOP_HOLDER_LIMIT, topHolderCache.holders)) {
    topHolderCache = {
      holders: rankedHolders,
      refreshAfter: Date.now() + TOP_HOLDER_CACHE_MS,
    };
    return rankedHolders;
  }

  return topHolderCache.holders;
}

function rankTopHolders(holders) {
  const dedupedHolders = [...new Map(
    holders.map((holder) => [holder.wallet.toLowerCase(), holder]),
  ).values()];

  return dedupedHolders
    .sort(
      (a, b) =>
        b.holdings.usdValue - a.holdings.usdValue ||
        Math.abs(b.flow7d.usdValue) - Math.abs(a.flow7d.usdValue),
    )
    .slice(0, TOP_HOLDER_LIMIT);
}

async function getHolderRegistryCandidates(whales) {
  const activeWallets = [...buildWalletStats(whales).values()]
    .sort(
      (a, b) =>
        getWalletPreBalanceScore(b) - getWalletPreBalanceScore(a) ||
        b.volume - a.volume,
    )
    .slice(0, 80);
  const registry = new Map();

  const routescanWallets = await fetchRoutescanTopHolderCandidates();

  for (const wallet of [
    ...routescanWallets,
    ...getConfiguredHolderCandidates(),
    ...activeWallets,
  ]) {
    registry.set(wallet.wallet.toLowerCase(), wallet);
  }

  return [...registry.values()];
}

async function fetchRoutescanTopHolderCandidates() {
  if (Date.now() < routescanTopHolderCache.expiresAt) {
    return routescanTopHolderCache.candidates;
  }

  const url = new URL(`${ROUTESCAN_BASE_URL}/addresses`);
  url.searchParams.set("limit", "120");
  url.searchParams.set("sort", "balance,desc");

  const response = await fetch(url, { signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS) });
  if (!response.ok) {
    return routescanTopHolderCache.candidates;
  }

  const payload = await response.json();
  const candidates = Array.isArray(payload.items)
    ? payload.items
        .map(normalizeRoutescanHolderCandidate)
        .filter(Boolean)
    : [];

  routescanTopHolderCache = {
    candidates,
    expiresAt: Date.now() + ROUTESCAN_TOP_HOLDER_CACHE_MS,
  };

  return candidates;
}

function normalizeRoutescanHolderCandidate(item) {
  if (!item?.address || !item.balance) {
    return null;
  }

  const localLabel = getWalletLabel(item.address);
  const providerLabel = item.name ? normalizeEntityLabel(item.name) : "";
  const label =
    localLabel.type !== "unknown"
      ? localLabel.label
      : providerLabel || "Unknown Wallet";
  const entityType =
    localLabel.type !== "unknown"
      ? localLabel.type
      : providerLabel
        ? inferEntityType(providerLabel)
        : "unknown_whale";
  const nativeAmount = Number(item.balance) / 10 ** AVAX_DECIMALS;
  const nativeUsdValue = Number(item.balanceValueUsd || 0);

  return {
    wallet: item.address,
    label,
    entityType,
    isExchange: entityType === "exchange",
    prefetchedBalance: {
      asset: "AVAX/WAVAX",
      amount: nativeAmount,
      usdValue: nativeUsdValue,
      nativeAmount,
      nativeUsdValue,
      wavaxAmount: 0,
      wavaxUsdValue: 0,
      source: "routescan-top-addresses",
    },
    volume: 0,
    count: 0,
    net: 0,
    avaxIn: 0,
    avaxUsdIn: 0,
    avaxInCount: 0,
    avaxOut: 0,
    avaxUsdOut: 0,
    avaxOutCount: 0,
    smartAccumulationAmount: 0,
    smartAccumulationUsd: 0,
    smartAccumulationCount: 0,
    exchangeInflowAmount: 0,
    exchangeInflowUsd: 0,
    exchangeInflowCount: 0,
    exchangeInUsd: 0,
    exchangeOutUsd: 0,
    largestUsd: 0,
    lastSeenMs: 0,
    holdings: {},
  };
}

async function resolveHolderRegistry(candidates, whales, price, options = {}) {
  const now = Date.now();
  const balanceCache = new Map();
  const currentAvaxPrice = Number(price?.price);
  const maxHolders = options.maxHolders || Number.POSITIVE_INFINITY;
  const candidatePool = candidates.slice(
    0,
    Number.isFinite(maxHolders) ? Math.max(maxHolders * 3, 60) : candidates.length,
  );

  const balanceRows = await mapWithConcurrency(candidatePool, WHALE_REGISTRY_CONCURRENCY, async (wallet) => {
    const cachedExchangeIdentity = getCachedExchangeLinkedIdentity(wallet.wallet);
    const effectiveWallet = {
      ...wallet,
      label: cachedExchangeIdentity
        ? cachedExchangeIdentity.label
        : normalizeEntityLabel(wallet.label || "Unknown Wallet"),
      entityType: cachedExchangeIdentity?.entityType || wallet.entityType,
      isExchange: Boolean(cachedExchangeIdentity?.isExchange || wallet.isExchange),
    };
    const allowed = effectiveWallet.isExchange || await isAllowedSpotlightWallet(effectiveWallet);
    if (!allowed) {
      return null;
    }

    const normalized = effectiveWallet.wallet.toLowerCase();
    if (!balanceCache.has(normalized)) {
      balanceCache.set(
        normalized,
        effectiveWallet.prefetchedBalance?.amount > 0
          ? Promise.resolve(effectiveWallet.prefetchedBalance)
          : resolveAvaxHolderBalance(effectiveWallet.wallet, currentAvaxPrice),
      );
    }
    const balance = await balanceCache.get(normalized);
    if (!balance || balance.usdValue < MIN_HOLDER_BALANCE_USD || balance.amount <= 0) {
      return null;
    }

    return {
      effectiveWallet,
      balance,
    };
  });

  const rankedBalanceRows = balanceRows
    .filter(Boolean)
    .sort((a, b) => b.balance.usdValue - a.balance.usdValue)
    .slice(0, maxHolders);

  const holders = await mapWithConcurrency(rankedBalanceRows, WHALE_REGISTRY_CONCURRENCY, async ({ effectiveWallet, balance }) => {
    const holderActivity = await getHolderAvaxActivity(effectiveWallet.wallet, whales, now, price);
    const flow24h = holderActivity.flow24h;
    const flow7d = holderActivity.flow7d;
    const flow30d = holderActivity.flow30d;
    const flow1y = holderActivity.flow1y;
    const direction = getHolderDirectionalLabel(effectiveWallet, whales, now);

    return {
      wallet: effectiveWallet.wallet,
      walletLabel: effectiveWallet.label,
      entityName: !["Unknown Wallet", "Unknown Whale"].includes(effectiveWallet.label)
        ? effectiveWallet.label
        : "",
      entityType: effectiveWallet.entityType || (effectiveWallet.isExchange ? "exchange" : "unknown_whale"),
      holdings: balance,
      flow24h,
      flow7d,
      flow30d,
      flow1y,
      direction,
      lastActiveAt: holderActivity.lastActiveAt,
    };
  });

  return holders.filter(Boolean).slice(0, maxHolders);
}

async function buildNativeAvaxWhales(whales, price, seededHolders = []) {
  const seededRanked = rankNativeAvaxWhales(
    reconcileHolderRefresh(nativeWhaleCache.holders, seededHolders, NATIVE_WHALE_LIMIT),
  );
  if (Date.now() < nativeWhaleCache.refreshAfter && nativeWhaleCache.holders.length) {
    const cachedRanked = rankNativeAvaxWhales(
      reconcileHolderRefresh(nativeWhaleCache.holders, seededRanked, NATIVE_WHALE_LIMIT),
    );
    nativeWhaleCache = {
      holders: cachedRanked,
      refreshAfter: nativeWhaleCache.refreshAfter,
    };
    return cachedRanked;
  }

  if (seededRanked.length >= NATIVE_WHALE_LIMIT) {
    nativeWhaleCache = {
      holders: seededRanked,
      refreshAfter: Date.now() + TOP_HOLDER_CACHE_MS,
    };
    return seededRanked;
  }

  const candidates = (await getHolderRegistryCandidates(whales)).filter(isNativeWhaleCandidate);
  const refreshed = await resolveHolderRegistry(candidates, whales, price, {
    maxHolders: Math.max(NATIVE_WHALE_LIMIT * 2, 20),
  });
  const ranked = rankNativeAvaxWhales(
    reconcileHolderRefresh(
      nativeWhaleCache.holders,
      [...seededHolders, ...refreshed],
      NATIVE_WHALE_LIMIT,
    ),
  );

  if (isValidHolderRefresh(ranked, NATIVE_WHALE_LIMIT, nativeWhaleCache.holders)) {
    nativeWhaleCache = {
      holders: ranked,
      refreshAfter: Date.now() + TOP_HOLDER_CACHE_MS,
    };
    return ranked;
  }

  return nativeWhaleCache.holders;
}

function rankNativeAvaxWhales(holders) {
  return [...new Map(
    holders
      .filter(isNativeWhaleHolder)
      .map((holder) => [holder.wallet.toLowerCase(), holder]),
  ).values()]
    .sort(
      (a, b) =>
        b.holdings.usdValue - a.holdings.usdValue ||
        getNativeConvictionScore(b) - getNativeConvictionScore(a) ||
        Math.abs(b.flow1y?.usdValue || 0) - Math.abs(a.flow1y?.usdValue || 0) ||
        Math.abs(b.flow30d?.usdValue || 0) - Math.abs(a.flow30d?.usdValue || 0),
    )
    .slice(0, NATIVE_WHALE_LIMIT);
}

function getNativeConvictionScore(holder) {
  const holdingsScore = Math.log10(Math.max(1, holder.holdings?.usdValue || 0));
  const longTermFlowScore = Math.log10(Math.max(1, Math.abs(holder.flow1y?.usdValue || 0)));
  const recentFlowScore = Math.log10(Math.max(1, Math.abs(holder.flow30d?.usdValue || 0)));
  const activityScore = holder.lastActiveAt ? 1 : 0;

  return holdingsScore * 3 + longTermFlowScore * 1.2 + recentFlowScore * 0.5 + activityScore;
}

function reconcileHolderRefresh(previousHolders = [], refreshedHolders = [], minimumRows = 1) {
  const previousByWallet = new Map(
    previousHolders
      .filter((holder) => holder?.wallet)
      .map((holder) => [holder.wallet.toLowerCase(), holder]),
  );
  const merged = new Map();

  for (const holder of refreshedHolders) {
    if (!isUsableHolder(holder)) {
      continue;
    }

    const key = holder.wallet.toLowerCase();
    merged.set(key, mergeHolderState(previousByWallet.get(key), holder));
  }

  for (const holder of previousHolders) {
    if (!isUsableHolder(holder)) {
      continue;
    }

    const key = holder.wallet.toLowerCase();
    if (!merged.has(key)) {
      merged.set(key, holder);
    }
  }

  const rows = [...merged.values()];
  const cappedRows = rows.slice(0, minimumRows);
  return rows.length >= minimumRows || !previousHolders.length
    ? cappedRows
    : previousHolders.slice(0, minimumRows);
}

function mergeHolderState(previous, next) {
  if (!previous) {
    return next;
  }

  return {
    ...previous,
    ...next,
    flow24h: chooseFreshFlow(previous.flow24h, next.flow24h),
    flow7d: chooseFreshFlow(previous.flow7d, next.flow7d),
    flow30d: chooseFreshFlow(previous.flow30d, next.flow30d),
    flow1y: chooseFreshFlow(previous.flow1y, next.flow1y),
    direction: chooseFreshDirection(previous, next),
    lastActiveAt: next.lastActiveAt || previous.lastActiveAt,
  };
}

function chooseFreshFlow(previousFlow, nextFlow) {
  if (hasFlowValue(nextFlow)) {
    return nextFlow;
  }

  return hasFlowValue(previousFlow) ? previousFlow : nextFlow || previousFlow || zeroAvaxFlow();
}

function chooseFreshDirection(previous, next) {
  const nextHasFlow =
    hasFlowValue(next.flow24h) ||
    hasFlowValue(next.flow7d) ||
    hasFlowValue(next.flow30d) ||
    hasFlowValue(next.flow1y);
  if (nextHasFlow || next.direction !== "Neutral") {
    return next.direction;
  }

  return previous.direction || next.direction;
}

function hasFlowValue(flow) {
  return Number.isFinite(flow?.usdValue) && Math.abs(flow.usdValue) > 0;
}

function zeroAvaxFlow() {
  return { asset: "AVAX/WAVAX", amount: 0, usdValue: 0 };
}

function isUsableHolder(holder) {
  return (
    holder?.wallet &&
    holder.holdings?.amount > 0 &&
    holder.holdings?.usdValue >= MIN_HOLDER_BALANCE_USD
  );
}

function isValidHolderRefresh(nextRows, targetRows, previousRows = []) {
  if (!nextRows.length) {
    return false;
  }

  if (previousRows.length && nextRows.length < Math.min(previousRows.length, targetRows)) {
    return false;
  }

  return nextRows.every(isUsableHolder);
}

function isNativeWhaleCandidate(wallet) {
  if (
    !wallet ||
    wallet.isExchange ||
    wallet.entityType === "exchange" ||
    isExcludedNativeWhaleAddress(wallet.wallet)
  ) {
    return false;
  }

  return !isExcludedNativeWhaleEntity(wallet.label, wallet.entityType);
}

function isNativeWhaleHolder(holder) {
  return (
    holder?.holdings?.usdValue >= MIN_HOLDER_BALANCE_USD &&
    holder.holdings.amount > 0 &&
    !isExcludedNativeWhaleAddress(holder.wallet) &&
    !isExcludedNativeWhaleEntity(
      holder.entityName || holder.walletLabel,
      holder.entityType,
    )
  );
}

function isExcludedNativeWhaleAddress(address = "") {
  return NATIVE_WHALE_BLOCKED_ADDRESSES.has(address.toLowerCase());
}

function isExcludedNativeWhaleEntity(label = "", entityType = "") {
  const normalized = label.toLowerCase();
  const blockedTypes = new Set([
    "exchange",
    "treasury",
    "bridge",
    "lp_protocol",
    "token",
    "staking",
    "market_maker",
  ]);

  return (
    blockedTypes.has(entityType) ||
    /(binance|bybit|coinbase|coinbase prime|bitget|okx|okex|kraken|kucoin|gate\.?io|htx|huobi|upbit|btcturk|btc turk|bithumb|bitfinex|mexc|bitstamp|bitbank|crypto\.com|cryptocom|xt\.com|\bxt\b|robinhood|\bace\b|wintermute|avalanche foundation|foundation|treasury|bridge|pool|router|lp|protocol|custodian|custody)/i.test(normalized)
  );
}

function getHolderDirectionalLabel(wallet, transfers, now) {
  const normalized = wallet.wallet.toLowerCase();
  const recent = transfers.filter((transfer) => {
    const timestampMs = new Date(transfer.timestamp).getTime();
    return (
      Number.isFinite(timestampMs) &&
      timestampMs >= now - TIMEFRAMES["7d"].windowMs &&
      isAvaxAsset(transfer.asset) &&
      (transfer.from?.toLowerCase() === normalized ||
        transfer.to?.toLowerCase() === normalized)
    );
  });

  const accumulationUsd = recent
    .filter(
      (transfer) =>
        transfer.to?.toLowerCase() === normalized &&
        isAccumulationTransfer(transfer.type),
    )
    .reduce((sum, transfer) => sum + transfer.usdValue, 0);

  const distributionUsd = recent
    .filter(
      (transfer) =>
        transfer.from?.toLowerCase() === normalized &&
        isDistributionTransfer(transfer.type),
    )
    .reduce((sum, transfer) => sum + transfer.usdValue, 0);

  if (accumulationUsd >= whaleThresholdUsd && accumulationUsd > distributionUsd) {
    return "Accumulating";
  }

  if (distributionUsd >= whaleThresholdUsd && distributionUsd > accumulationUsd) {
    return "Distributing";
  }

  if (wallet.isExchange && recent.length) {
    return "Routing";
  }

  return "Neutral";
}

async function resolveAvaxHolderBalance(address, currentAvaxPrice) {
  const glacierBalance = await fetchWalletAvaxBalance(address).catch(() => null);
  if (glacierBalance && glacierBalance.amount > 0) {
    return glacierBalance;
  }

  return fetchSnowtraceAvaxBalance(address, currentAvaxPrice).catch(() => null);
}

function getConfiguredHolderCandidates() {
  return Object.values(labeledWallets).flatMap((group) =>
    group.addresses.map((address) => ({
      wallet: address,
      label: group.label,
      entityType: group.type,
      isExchange: group.type === "exchange",
      volume: 0,
      count: 0,
      net: 0,
      avaxIn: 0,
      avaxUsdIn: 0,
      avaxInCount: 0,
      avaxOut: 0,
      avaxUsdOut: 0,
      avaxOutCount: 0,
      smartAccumulationAmount: 0,
      smartAccumulationUsd: 0,
      smartAccumulationCount: 0,
      exchangeInflowAmount: 0,
      exchangeInflowUsd: 0,
      exchangeInflowCount: 0,
      exchangeInUsd: 0,
      exchangeOutUsd: 0,
      largestUsd: 0,
      lastSeenMs: 0,
      holdings: {},
    })),
  );
}

async function getHolderAvaxActivity(address, whales, now, price) {
  const fallback24h = getWindowAvaxFlow(address, whales, now - TIMEFRAMES["24h"].windowMs);
  const fallback7d = getWindowAvaxFlow(address, whales, now - TIMEFRAMES["7d"].windowMs);
  const fallback30d = getWindowAvaxFlow(address, whales, now - TIMEFRAMES["30d"].windowMs);
  const fallback1y = getWindowAvaxFlow(address, whales, now - LONG_TERM_NATIVE_WINDOW_MS);
  const fallbackLastSeen = whales
    .filter(
      (whale) =>
        whale.from?.toLowerCase() === address.toLowerCase() ||
        whale.to?.toLowerCase() === address.toLowerCase(),
    )
    .map((whale) => new Date(whale.timestamp).getTime())
    .filter(Number.isFinite)
    .sort((a, b) => b - a)[0];

  const addressTransactions = await getCachedHolderTransactions(
    address,
    now - LONG_TERM_NATIVE_WINDOW_MS,
  );
  if (!addressTransactions.length) {
    return {
      flow24h: fallback24h,
      flow7d: fallback7d,
      flow30d: fallback30d,
      flow1y: fallback1y,
      lastActiveAt: fallbackLastSeen ? new Date(fallbackLastSeen).toISOString() : null,
    };
  }

  const txFlow24h = getWindowNativeTxFlow(
    address,
    addressTransactions,
    now - TIMEFRAMES["24h"].windowMs,
    price,
  );
  const txFlow7d = getWindowNativeTxFlow(
    address,
    addressTransactions,
    now - TIMEFRAMES["7d"].windowMs,
    price,
  );
  const txFlow30d = getWindowNativeTxFlow(
    address,
    addressTransactions,
    now - TIMEFRAMES["30d"].windowMs,
    price,
  );
  const txFlow1y = getWindowNativeTxFlow(
    address,
    addressTransactions,
    now - LONG_TERM_NATIVE_WINDOW_MS,
    price,
  );
  const latestTxMs = addressTransactions
    .map(getTransactionTimestampMs)
    .filter(Number.isFinite)
    .sort((a, b) => b - a)[0];

  return {
    flow24h: mergeAvaxFlows(fallback24h, txFlow24h),
    flow7d: mergeAvaxFlows(fallback7d, txFlow7d),
    flow30d: mergeAvaxFlows(fallback30d, txFlow30d),
    flow1y: mergeAvaxFlows(fallback1y, txFlow1y),
    lastActiveAt: latestTxMs
      ? new Date(Math.max(latestTxMs, fallbackLastSeen || 0)).toISOString()
      : fallbackLastSeen
        ? new Date(fallbackLastSeen).toISOString()
        : null,
  };
}

async function getCachedHolderTransactions(address, cutoffMs) {
  const normalized = address.toLowerCase();
  const cached = holderActivityCache.get(normalized);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.transactions;
  }

  let transactions = await fetchAddressTransactions({
    address,
    pageSize: 100,
    pageLimit: 8,
    cutoffMs,
  }).catch(() => []);

  if (!transactions.length) {
    transactions = await fetchSnowtraceTxList(address).catch(() => []);
  }

  if (!transactions.length && cached?.transactions?.length) {
    return cached.transactions;
  }

  if (!transactions.length) {
    return [];
  }

  holderActivityCache.set(normalized, {
    transactions,
    expiresAt: Date.now() + HOLDER_ACTIVITY_CACHE_MS,
  });

  return transactions;
}

function getTransactionTimestampMs(tx) {
  const nativeTx = tx.nativeTransaction || tx;
  return (
    nativeTx.blockTimestampMilliseconds ||
    Number(nativeTx.blockTimestamp) * 1000 ||
    Number(nativeTx.timeStamp) * 1000 ||
    Date.parse(nativeTx.timestamp || nativeTx.blockTimestampISO || "")
  );
}

function getWindowNativeTxFlow(address, transactions, cutoffMs, price) {
  const normalized = address.toLowerCase();
  const avaxPrice = Number(price?.price);

  return transactions.reduce(
    (flow, tx) => {
      const nativeTx = tx.nativeTransaction || tx;
      const timestampMs = getTransactionTimestampMs(tx);
      if (!Number.isFinite(timestampMs) || timestampMs < cutoffMs) {
        return flow;
      }

      const amount = toAvax(nativeTx.value);
      if (!Number.isFinite(amount) || amount <= 0) {
        return flow;
      }

      const from = (nativeTx.from?.address || nativeTx.from || "").toLowerCase();
      const to = (nativeTx.to?.address || nativeTx.to || "").toLowerCase();
      const direction = to === normalized ? 1 : from === normalized ? -1 : 0;
      if (!direction) {
        return flow;
      }

      flow.amount += amount * direction;
      flow.usdValue += amount * (Number.isFinite(avaxPrice) ? avaxPrice : 0) * direction;
      return flow;
    },
    { asset: "AVAX/WAVAX", amount: 0, usdValue: 0 },
  );
}

function mergeAvaxFlows(scanFlow, addressFlow) {
  if (Math.abs(addressFlow.usdValue) >= Math.abs(scanFlow.usdValue)) {
    return addressFlow;
  }

  return scanFlow;
}

function getWindowAvaxFlow(address, whales, cutoffMs) {
  const normalized = address.toLowerCase();

  return whales.reduce(
    (flow, whale) => {
      const timestampMs = new Date(whale.timestamp).getTime();
      if (!isAvaxAsset(whale.asset) || !Number.isFinite(timestampMs) || timestampMs < cutoffMs) {
        return flow;
      }

      if (whale.to?.toLowerCase() === normalized) {
        flow.amount += whale.amount;
        flow.usdValue += whale.usdValue;
      }

      if (whale.from?.toLowerCase() === normalized) {
        flow.amount -= whale.amount;
        flow.usdValue -= whale.usdValue;
      }

      return flow;
    },
    { asset: "AVAX/WAVAX", amount: 0, usdValue: 0 },
  );
}

function buildPulse(whales, price, timeframe) {
  const volume = whales.reduce((sum, whale) => sum + whale.usdValue, 0);
  const largest = whales.reduce((max, whale) => Math.max(max, whale.usdValue), 0);
  const accumulation = whales.filter((whale) => isAccumulationTransfer(whale.type)).length;
  const distribution = whales.filter((whale) => isDistributionTransfer(whale.type)).length;
  const sentiment = accumulation >= distribution ? "Accumulating" : "Distributing";

  return [
    {
      label: "AVAX price",
      value: Number.isFinite(price.price) ? `$${price.price.toFixed(2)}` : "Unavailable",
      delta: price.source,
    },
    { label: "Whale sentiment", value: sentiment, delta: `${whales.length} signals` },
    { label: `${TIMEFRAMES[timeframe].label} whale volume`, value: `$${(volume / 1000000).toFixed(1)}M`, delta: "AVAX flow" },
    { label: "Largest transfer", value: `$${(largest / 1000000).toFixed(1)}M`, delta: "C-Chain" },
  ];
}

function dedupeTransfers(transfers) {
  const seen = new Map();

  for (const transfer of transfers) {
    const key = [
      transfer.hash,
      transfer.from.toLowerCase(),
      transfer.to.toLowerCase(),
      transfer.amount.toFixed(8),
      transfer.asset,
    ].join(":");

    if (!seen.has(key)) {
      seen.set(key, transfer);
    }
  }

  return [...seen.values()];
}

async function enrichTransferIdentities(transfers) {
  const identityCache = new Map();

  async function resolve(address, contextName) {
    const key = `${address?.toLowerCase() || ""}:${contextName || ""}`;
    if (!identityCache.has(key)) {
      identityCache.set(key, resolveIdentityWithExchangeCache(address, contextName));
    }

    return identityCache.get(key);
  }

  const enriched = await Promise.all(
    transfers.map(async (transfer) => ({
      ...transfer,
      fromIdentity: await resolve(transfer.from, transfer.fromEntity),
      toIdentity: await resolve(transfer.to, transfer.toEntity),
    })),
  );

  return reconcileExchangeLinkedIdentities(enriched);
}

async function resolveIdentityWithExchangeCache(address, contextName) {
  const identity = await resolveAddressIdentity(address, contextName);
  const cached = getCachedExchangeLinkedIdentity(address);

  if (cached && isUnknownIdentity(identity)) {
    return cached;
  }

  const contractIdentity = await resolveContractFallbackIdentity(address, identity);
  if (contractIdentity) {
    return contractIdentity;
  }

  if (identity?.isExchange || identity?.entityType === "exchange") {
    rememberExchangeLinkedIdentity(address, identity);
  }

  return identity;
}

async function resolveContractFallbackIdentity(address, identity) {
  if (!address || !isUnknownIdentity(identity)) {
    return null;
  }

  const normalized = address.toLowerCase();
  const cached = contractIdentityCache.get(normalized);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.identity;
  }

  const isContract = await isContractAddress(address).catch(() => false);
  const contractIdentity = isContract
    ? {
        address,
        label: "Contract",
        entityType: "token_contract",
        source: "contract-bytecode",
        verified: true,
        isExchange: false,
        isInfrastructure: true,
        isSmartWallet: false,
      }
    : null;

  contractIdentityCache.set(normalized, {
    identity: contractIdentity,
    expiresAt: Date.now() + CONTRACT_IDENTITY_CACHE_MS,
  });

  return contractIdentity;
}

function reconcileExchangeLinkedIdentities(transfers) {
  const stats = buildExchangeRelationshipStats(transfers);

  return transfers.map((transfer) => {
    const fromIdentity = getExchangePromotedIdentity(
      transfer.from,
      transfer.fromIdentity,
      stats,
    );
    const toIdentity = getExchangePromotedIdentity(
      transfer.to,
      transfer.toIdentity,
      stats,
    );

    return {
      ...transfer,
      fromIdentity,
      toIdentity,
    };
  });
}

function buildExchangeRelationshipStats(transfers) {
  const stats = new Map();

  function ensure(address) {
    const normalized = address?.toLowerCase();
    if (!normalized) {
      return null;
    }

    if (!stats.has(normalized)) {
      stats.set(normalized, {
        address,
        totalTx: 0,
        totalUsd: 0,
        uniqueCounterparties: new Set(),
        exchangeLinks: 0,
        exchangeUsd: 0,
        exchangeLabels: new Map(),
        directions: new Set(),
      });
    }

    return stats.get(normalized);
  }

  for (const transfer of transfers) {
    const from = ensure(transfer.from);
    const to = ensure(transfer.to);

    if (from && transfer.to) {
      from.totalTx += 1;
      from.totalUsd += Number(transfer.usdValue || 0);
      from.uniqueCounterparties.add(transfer.to.toLowerCase());
      addExchangeCounterpartyStats(from, transfer.toIdentity, "out", transfer.usdValue);
    }

    if (to && transfer.from) {
      to.totalTx += 1;
      to.totalUsd += Number(transfer.usdValue || 0);
      to.uniqueCounterparties.add(transfer.from.toLowerCase());
      addExchangeCounterpartyStats(to, transfer.fromIdentity, "in", transfer.usdValue);
    }
  }

  return stats;
}

function addExchangeCounterpartyStats(stats, counterpartyIdentity, direction, usdValue) {
  if (!counterpartyIdentity?.isExchange && counterpartyIdentity?.entityType !== "exchange") {
    return;
  }

  const label = getCanonicalExchangeFamily(counterpartyIdentity.label);
  stats.exchangeLinks += 1;
  stats.exchangeUsd += Number(usdValue || 0);
  stats.directions.add(direction);
  stats.exchangeLabels.set(label, (stats.exchangeLabels.get(label) || 0) + 1);
}

function getExchangePromotedIdentity(address, identity, stats) {
  if (!address || !isUnknownIdentity(identity)) {
    return identity;
  }

  const cached = getCachedExchangeLinkedIdentity(address);
  if (cached) {
    return cached;
  }

  const relationship = stats.get(address.toLowerCase());
  const inference = evaluateExchangeLinkedRelationship(relationship, identity);
  if (!inference.promoted) {
    return identity;
  }

  const label = getDominantExchangeFamilyLabel(relationship);
  const promoted = {
    address,
    label,
    entityType: "exchange",
    source: "exchange-cluster",
    verified: false,
    isExchange: true,
    isInfrastructure: false,
    isSmartWallet: false,
    inferredExchange: true,
    confidence: inference.confidence,
    inferenceReasons: inference.reasons,
    linkedEntities: inference.linkedEntities,
    matchedPatterns: inference.matchedPatterns,
    clusteringEvidence: inference.clusteringEvidence,
    providerReconciliation: inference.providerReconciliation,
  };

  rememberExchangeLinkedIdentity(address, promoted);
  return promoted;
}

function evaluateExchangeLinkedRelationship(relationship, identity) {
  if (!relationship) {
    return {
      promoted: false,
      confidence: 0,
      reasons: [],
      linkedEntities: [],
      matchedPatterns: [],
      clusteringEvidence: {},
      providerReconciliation: getProviderReconciliationState(identity),
    };
  }

  const uniqueCounterpartyCount = relationship.uniqueCounterparties.size;
  const hasBidirectionalExchangeFlow = relationship.directions.size > 1;
  const linkedEntities = [...relationship.exchangeLabels.keys()].sort();
  const reasons = [];
  const matchedPatterns = [];
  let confidence = 0;

  if (relationship.exchangeLinks >= 3 && uniqueCounterpartyCount >= 2) {
    confidence += 34;
    reasons.push("repeated exchange counterparties");
    matchedPatterns.push("exchange-counterparty-repeat");
  }

  if (hasBidirectionalExchangeFlow && relationship.exchangeLinks >= 2) {
    confidence += 26;
    reasons.push("repeated bidirectional exchange flow");
    matchedPatterns.push("bidirectional-exchange-flow");
  }

  if (relationship.exchangeUsd >= whaleThresholdUsd * 4) {
    confidence += 18;
    reasons.push("high-value exchange-linked routing");
    matchedPatterns.push("high-value-exchange-routing");
  }

  if (relationship.totalTx >= 5 && uniqueCounterpartyCount >= 4) {
    confidence += 18;
    reasons.push("high-frequency routing behavior");
    matchedPatterns.push("high-frequency-routing");
  }

  if (uniqueCounterpartyCount >= 5 && relationship.directions.has("out")) {
    confidence += 12;
    reasons.push("deposit-style fanout");
    matchedPatterns.push("deposit-fanout");
  }

  if (uniqueCounterpartyCount >= 5 && relationship.directions.has("in")) {
    confidence += 12;
    reasons.push("withdrawal-style aggregation");
    matchedPatterns.push("withdrawal-aggregation");
  }

  if (linkedEntities.length > 1) {
    confidence += 8;
    reasons.push("exchange-linked cluster overlap");
    matchedPatterns.push("multi-exchange-cluster-overlap");
  }

  const providerReconciliation = getProviderReconciliationState(identity);
  if (providerReconciliation.partialExchangeLabel) {
    confidence += 20;
    reasons.push("provider/Snowtrace partial label");
    matchedPatterns.push("provider-partial-exchange-label");
  }

  confidence = Math.min(100, confidence);

  return {
    promoted: confidence >= 72 && relationship.exchangeLinks >= 2,
    confidence,
    reasons,
    linkedEntities,
    matchedPatterns,
    clusteringEvidence: {
      totalTx: relationship.totalTx,
      totalUsd: relationship.totalUsd,
      exchangeLinks: relationship.exchangeLinks,
      exchangeUsd: relationship.exchangeUsd,
      uniqueCounterparties: uniqueCounterpartyCount,
      directions: [...relationship.directions].sort(),
      dominantEntity: getDominantExchangeFamilyLabel(relationship),
    },
    providerReconciliation,
  };
}

function getProviderReconciliationState(identity) {
  const label = identity?.label || "";
  const source = identity?.source || "unknown";
  const partialExchangeLabel =
    !identity?.isExchange &&
    /(hot wallet|deposit|withdrawal|exchange|cex|custody|custodian)/i.test(label);

  return {
    source,
    label,
    verified: Boolean(identity?.verified),
    entityType: identity?.entityType || "unknown",
    partialExchangeLabel,
    wasFallback: !identity || source === "fallback",
  };
}

function getDominantExchangeFamilyLabel(relationship) {
  const ranked = [...relationship.exchangeLabels.entries()].sort((a, b) => b[1] - a[1]);
  if (!ranked.length) {
    return "Exchange Wallet";
  }

  const [label, count] = ranked[0];
  const secondCount = ranked[1]?.[1] || 0;
  const dominance = count / Math.max(1, relationship.exchangeLinks);
  const hasCompetingExchangeFamily = secondCount > 0;
  const clearLead = count - secondCount >= 3;

  return dominance >= 0.9 && (!hasCompetingExchangeFamily || clearLead)
    ? label
    : "Exchange Wallet";
}

function getCanonicalExchangeFamily(label = "") {
  return normalizeEntityLabel(label).replace(/\s+Hot Wallet$/i, "");
}

function isUnknownIdentity(identity) {
  return (
    !identity ||
    identity.source === "fallback" ||
    identity.entityType === "unknown" ||
    identity.entityType === "unknown_whale" ||
    identity.label === "Unknown Wallet" ||
    identity.label === "Unknown Whale" ||
    /^0x[a-fA-F0-9]{4}\.\.\.[a-fA-F0-9]{4}$/.test(identity.label || "")
  );
}

function isInfrastructureIdentity(identity) {
  return Boolean(
    identity?.isInfrastructure ||
      INFRASTRUCTURE_ENTITY_TYPES.has(identity?.entityType || "") ||
      /contract|router|pool|bridge|vault|staking|proxy/i.test(identity?.label || ""),
  );
}

function rememberExchangeLinkedIdentity(address, identity) {
  if (!address || !identity) {
    return identity;
  }

  const existing = exchangeLinkedIdentityCache.get(address.toLowerCase())?.identity;
  if (existing?.verified && !identity.verified) {
    return existing;
  }

  if (
    existing?.inferredExchange &&
    identity.inferredExchange &&
    Number(existing.confidence || 0) > Number(identity.confidence || 0)
  ) {
    return existing;
  }

  exchangeLinkedIdentityCache.set(address.toLowerCase(), {
    identity,
    expiresAt: Date.now() + EXCHANGE_LINKED_IDENTITY_CACHE_MS,
  });

  return identity;
}

function getCachedExchangeLinkedIdentity(address) {
  const cached = exchangeLinkedIdentityCache.get(address?.toLowerCase());
  if (!cached || Date.now() > cached.expiresAt) {
    return null;
  }

  return cached.identity;
}

function scoreTransfer(transfer, allTransfers) {
  const fromCount = allTransfers.filter(
    (item) => item.from.toLowerCase() === transfer.from.toLowerCase(),
  ).length;
  const toCount = allTransfers.filter(
    (item) => item.to.toLowerCase() === transfer.to.toLowerCase(),
  ).length;
  const exchangeWeight =
    isAccumulationTransfer(transfer.type) || isDistributionTransfer(transfer.type)
      ? 1.45
      : 1;
  const activityWeight = 1 + Math.min(0.5, (fromCount + toCount) * 0.05);
  const assetWeight = getAssetPriorityWeight(transfer.asset);

  return transfer.usdValue * exchangeWeight * activityWeight * assetWeight;
}

function getAssetPriorityWeight(asset = "") {
  const weights = {
    AVAX: 8,
    WAVAX: 7,
    "BTC.b": 3.2,
    "WETH.e": 2.8,
    USDC: 0.28,
    USDT: 0.25,
    "USDC.e": 0.22,
    "DAI.e": 0.2,
  };

  return weights[asset] || 1;
}

function isSurfaceableTransfer(transfer) {
  return (
    !isZeroAddress(transfer.from) &&
    !isZeroAddress(transfer.to) &&
    !transfer.fromIdentity?.isInfrastructure &&
    !transfer.toIdentity?.isInfrastructure
  );
}

async function buildVerifiedWhaleRegistry(transfers, seededHolders = [], currentAvaxPrice) {
  const addresses = getWhaleRegistryCandidates(transfers);
  const registry = new Map();

  for (const holder of seededHolders) {
    if ((holder.holdings?.usdValue || 0) >= MIN_WHALE_REGISTRY_USD) {
      const entityType = holder.entityType || (holder.isExchange ? "exchange" : "unknown_whale");
      registry.set(holder.wallet.toLowerCase(), {
        address: holder.wallet,
        avaxHoldings: holder.holdings.amount,
        avaxValueUsd: holder.holdings.usdValue,
        whaleTier: getWhaleTier(holder.holdings.amount),
        verifiedEntity: holder.walletLabel !== "Unknown Whale" ? holder.walletLabel : "",
        entityType,
        isExchange: entityType === "exchange" || Boolean(holder.isExchange),
        lastVerifiedAt: new Date().toISOString(),
      });
    }
  }

  const verified = await mapWithConcurrency(addresses, WHALE_REGISTRY_CONCURRENCY, async (address) => {
    const transfer = transfers.find(
      (item) =>
        item.from?.toLowerCase() === address ||
        item.to?.toLowerCase() === address,
    );
    const identity =
      transfer?.from?.toLowerCase() === address
        ? transfer.fromIdentity
        : transfer?.toIdentity;
    const whale = await getVerifiedWhale(address, identity, currentAvaxPrice);

    return whale ? [address, whale] : null;
  });

  for (const result of verified) {
    if (result) {
      registry.set(result[0], result[1]);
    }
  }

  return registry;
}

function getWhaleRegistryCandidates(transfers) {
  const scored = new Map();

  for (const transfer of transfers) {
    for (const side of ["from", "to"]) {
      const address = transfer[side]?.toLowerCase();
      const identity = side === "from" ? transfer.fromIdentity : transfer.toIdentity;
      if (!address || isZeroAddress(address) || identity?.isInfrastructure) {
        continue;
      }

      const current = scored.get(address) || { address, score: 0 };
      current.score += transfer.usdValue * getAssetPriorityWeight(transfer.asset);
      if (identity?.isExchange) {
        current.score *= 1.2;
      }
      scored.set(address, current);
    }
  }

  return [...scored.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_WHALE_REGISTRY_VERIFICATIONS)
    .map((candidate) => candidate.address);
}

async function getVerifiedWhale(address, identity, currentAvaxPrice) {
  if (!address || isZeroAddress(address) || identity?.isInfrastructure) {
    return null;
  }

  const normalized = address.toLowerCase();
  const cached = whaleRegistryCache.get(normalized);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.whale;
  }

  const candidate = {
    wallet: address,
    isExchange: Boolean(identity?.isExchange),
  };
  const allowed = candidate.isExchange || await isAllowedSpotlightWallet(candidate);
  if (!allowed) {
    whaleRegistryCache.set(normalized, {
      whale: null,
      expiresAt: Date.now() + WHALE_REGISTRY_CACHE_MS,
    });
    return null;
  }

  const balance = await resolveAvaxHolderBalance(address, currentAvaxPrice);
  const whale =
    balance && balance.usdValue >= MIN_WHALE_REGISTRY_USD && balance.amount > 0
      ? {
          address,
          avaxHoldings: balance.amount,
          avaxValueUsd: balance.usdValue,
          whaleTier: getWhaleTier(balance.amount),
          verifiedEntity: identity?.verified ? identity.label : "",
          entityType: identity?.entityType || (identity?.isExchange ? "exchange" : "unknown_whale"),
          isExchange: Boolean(identity?.isExchange),
          lastVerifiedAt: new Date().toISOString(),
        }
      : null;

  whaleRegistryCache.set(normalized, {
    whale,
    expiresAt: Date.now() + WHALE_REGISTRY_CACHE_MS,
  });

  return whale;
}

function getWhaleTier(avaxAmount = 0) {
  if (avaxAmount >= 1000000) {
    return "Mega Whale";
  }

  if (avaxAmount >= 100000) {
    return "Whale";
  }

  return "Dolphin";
}

async function fetchSnowtraceAvaxBalance(address, currentAvaxPrice) {
  if (!snowtraceApiKey || !Number.isFinite(currentAvaxPrice) || currentAvaxPrice <= 0) {
    return null;
  }

  const [nativeRaw, wavaxRaw] = await Promise.all([
    fetchSnowtraceBalance(address),
    fetchSnowtraceBalance(address, wavaxAddress),
  ]);
  if (nativeRaw === null && wavaxRaw === null) {
    return null;
  }

  const nativeAmount = Number(nativeRaw || 0) / 10 ** AVAX_DECIMALS;
  const wavaxAmount = Number(wavaxRaw || 0) / 10 ** AVAX_DECIMALS;
  const amount = nativeAmount + wavaxAmount;

  return {
    asset: "AVAX/WAVAX",
    amount,
    usdValue: amount * currentAvaxPrice,
    nativeAmount,
    nativeUsdValue: nativeAmount * currentAvaxPrice,
    wavaxAmount,
    wavaxUsdValue: wavaxAmount * currentAvaxPrice,
    source: "snowtrace-balances",
  };
}

async function fetchSnowtraceHolderNativeTransfers(
  holders,
  cutoffMs,
  currentAvaxPrice,
  options = {},
) {
  if (!snowtraceApiKey || !Number.isFinite(currentAvaxPrice) || currentAvaxPrice <= 0) {
    return [];
  }

  const candidates = holders.slice(0, options.limit || 6);
  if (!candidates.length) {
    return [];
  }

  const walletKey = candidates.map((holder) => holder.wallet.toLowerCase()).join(",");
  const txOffset = Math.min(Math.max(Number(options.txOffset || 80), 1), 1000);
  const cacheKey = options.cacheKey ? `${options.cacheKey}:${txOffset}:${walletKey}` : "";
  if (cacheKey) {
    const cached = heroNativeTransferCache.get(cacheKey);
    if (cached && Date.now() < cached.expiresAt) {
      return cached.transfers;
    }
  }
  const transfers = [];

  const fetchHolderTransfers = async (holder) => {
    const holderTransfers = [];
    let txs = await fetchAddressTransactions({
      address: holder.wallet,
      pageSize: 100,
      pageLimit: options.glacierPageLimit || 8,
      cutoffMs,
    }).catch(() => []);

    if (!txs.length) {
      txs = await fetchSnowtraceTxList(holder.wallet, { offset: txOffset }).catch(() => []);
    }

    for (const tx of txs) {
      const nativeTx = tx.nativeTransaction || tx;
      const timestampMs = getTransactionTimestampMs(tx);
      const amount = toAvax(nativeTx.value);
      const usdValue = amount * currentAvaxPrice;
      const hash = nativeTx.txHash || nativeTx.hash || tx.hash;
      const from = nativeTx.from?.address || nativeTx.from || "";
      const to = nativeTx.to?.address || nativeTx.to || "";

      if (
        nativeTx.isError === "1" ||
        !hash ||
        !from ||
        !to ||
        !Number.isFinite(timestampMs) ||
        timestampMs < cutoffMs ||
        usdValue < whaleThresholdUsd ||
        amount <= 0
      ) {
        continue;
      }

      holderTransfers.push({
        hash,
        from,
        to,
        fromEntity: "",
        toEntity: "",
        amount,
        usdValue,
        timestamp: new Date(timestampMs).toISOString(),
        method: nativeTx.functionName || nativeTx.method || "native transfer",
        asset: "AVAX",
        source: tx.nativeTransaction ? "glacier-holder-transactions" : "snowtrace-holder-txlist",
      });
    }

    return holderTransfers;
  };

  const concurrency = Math.min(Math.max(Number(options.concurrency || 1), 1), 4);
  for (let index = 0; index < candidates.length; index += concurrency) {
    const batch = candidates.slice(index, index + concurrency);
    const results = await Promise.all(batch.map(fetchHolderTransfers));
    transfers.push(...results.flat());

    if (index + concurrency < candidates.length) {
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
  }

  const enriched = await enrichTransferIdentities(dedupeTransfers(transfers));
  const hydrated = hydrateActivityTransfers(enriched.filter(isSurfaceableTransfer));
  if (cacheKey) {
    heroNativeTransferCache.set(cacheKey, {
      transfers: hydrated,
      expiresAt: Date.now() + HERO_ASSET_TRANSFER_CACHE_MS,
    });
  }

  return hydrated;
}

async function fetchSnowtraceTxList(address, options = {}) {
  const url = new URL(snowtraceApiUrl);
  const offset = Math.min(Math.max(Number(options.offset || 80), 1), 1000);
  url.searchParams.set("module", "account");
  url.searchParams.set("action", "txlist");
  url.searchParams.set("address", address);
  url.searchParams.set("startblock", "0");
  url.searchParams.set("endblock", "99999999");
  url.searchParams.set("page", "1");
  url.searchParams.set("offset", String(offset));
  url.searchParams.set("sort", "desc");
  url.searchParams.set("apikey", snowtraceApiKey);

  const response = await fetch(url, { signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS) });
  if (!response.ok) {
    return [];
  }

  const payload = await response.json();
  return Array.isArray(payload.result) ? payload.result : [];
}

async function fetchSnowtraceBalance(address, tokenAddress = "") {
  const url = new URL(snowtraceApiUrl);
  url.searchParams.set("module", "account");
  url.searchParams.set("action", tokenAddress ? "tokenbalance" : "balance");
  url.searchParams.set("address", address);
  url.searchParams.set("tag", "latest");
  url.searchParams.set("apikey", snowtraceApiKey);
  if (tokenAddress) {
    url.searchParams.set("contractaddress", tokenAddress);
  }

  const response = await fetch(url, { signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS) });
  if (!response.ok) {
    return null;
  }

  const payload = await response.json();
  if (payload.status === "0" && !/OK|No transactions/i.test(payload.message || "")) {
    return null;
  }

  return typeof payload.result === "string" ? payload.result : null;
}

function attachWhaleMetadata(transfer, registry) {
  const fromWhale = registry.get(transfer.from.toLowerCase()) || null;
  const toWhale = registry.get(transfer.to.toLowerCase()) || null;
  const fromFlowWhale = fromWhale || getFlowQualifiedWhale(transfer, "from", toWhale);
  const toFlowWhale = toWhale || getFlowQualifiedWhale(transfer, "to", fromWhale);

  return {
    ...transfer,
    whaleQualification: {
      from: fromFlowWhale,
      to: toFlowWhale,
      qualified: Boolean(fromFlowWhale || toFlowWhale),
    },
  };
}

function getFlowQualifiedWhale(transfer, side, counterpartyWhale) {
  if (
    !isAvaxAsset(transfer.asset) ||
    transfer.usdValue < whaleThresholdUsd ||
    isZeroAddress(transfer[side])
  ) {
    return null;
  }

  // Only the receiver side can be provisionally qualified by a fresh exchange
  // outflow. Senders still need registry/balance proof; otherwise empty
  // one-hop wallets can leak into the feed as fake whale distribution.
  if (side === "from") {
    return null;
  }

  const sideIdentity = side === "from" ? transfer.fromIdentity : transfer.toIdentity;
  const otherIdentity = side === "from" ? transfer.toIdentity : transfer.fromIdentity;
  const otherIsExchange =
    counterpartyWhale?.isExchange ||
    counterpartyWhale?.entityType === "exchange" ||
    otherIdentity?.isExchange;
  const otherLabel = getWalletLabel(transfer[side === "from" ? "to" : "from"]);
  const otherLocalExchange = otherLabel?.isExchange || otherLabel?.type === "exchange";

  if (
    sideIdentity?.isExchange ||
    sideIdentity?.entityType === "exchange" ||
    sideIdentity?.entityType === "market_maker" ||
    isInfrastructureIdentity(sideIdentity) ||
    isInfrastructureIdentity(otherIdentity) ||
    (!otherIsExchange && !otherLocalExchange)
  ) {
    return null;
  }

  return {
    address: transfer[side],
    avaxHoldings: transfer.amount,
    avaxValueUsd: transfer.usdValue,
    whaleTier: getWhaleTier(transfer.amount),
    verifiedEntity: "",
    entityType: "unknown_whale",
    isExchange: false,
    lastVerifiedAt: new Date().toISOString(),
    source: "flow-qualified-avax",
  };
}

function isVerifiedWhaleTransfer(transfer) {
  return Boolean(transfer.whaleQualification?.qualified);
}

function isVerifiedLiveWhaleTransfer(transfer) {
  return getFeedSignalScore(transfer) >= 55;
}

function isPrivateVerifiedWhale(whale) {
  return Boolean(
    whale &&
      whale.avaxValueUsd >= MIN_WHALE_REGISTRY_USD &&
      whale.avaxHoldings > 0 &&
      whale.source !== "flow-qualified-avax" &&
      !whale.isExchange &&
      whale.entityType !== "exchange" &&
      !INFRASTRUCTURE_ENTITY_TYPES.has(whale.entityType || "") &&
      whale.entityType !== "market_maker",
  );
}

function isExchangeBackedFlowWhale(transfer, side) {
  const whale = transfer.whaleQualification?.[side];
  if (
    !whale ||
    whale.source !== "flow-qualified-avax" ||
    !isAvaxAsset(transfer.asset) ||
    whale.avaxValueUsd < MIN_WHALE_REGISTRY_USD ||
    whale.avaxHoldings <= 0
  ) {
    return false;
  }

  const sideIdentity = side === "from" ? transfer.fromIdentity : transfer.toIdentity;
  const otherIdentity = side === "from" ? transfer.toIdentity : transfer.fromIdentity;
  const otherAddress = side === "from" ? transfer.to : transfer.from;
  const otherLabel = getWalletLabel(otherAddress);

  return Boolean(
    !isInfrastructureIdentity(sideIdentity) &&
      !isInfrastructureIdentity(otherIdentity) &&
      (otherIdentity?.isExchange ||
        otherIdentity?.entityType === "exchange" ||
        otherLabel?.isExchange ||
        otherLabel?.type === "exchange"),
  );
}

function hasStablecoinFeedWhaleContext(whale) {
  return Boolean(
    isPrivateVerifiedWhale(whale) &&
      (whale.verifiedEntity ||
        whale.whaleTier === "Whale" ||
        whale.whaleTier === "Mega Whale" ||
        whale.avaxValueUsd >= whaleThresholdUsd * 2),
  );
}

function isLiveFeedAsset(asset = "") {
  return isAvaxAsset(asset) || isBridgedAsset(asset);
}

function buildLiveWhaleFeedCandidates(transfers, registry, options = {}) {
  const hydrated = transfers
    .map((tx) => attachWhaleMetadata(tx, registry));
  const pairCounts = buildTransferPairCounts(hydrated);
  const eligible = hydrated.filter(
    (tx) =>
      isFeedTrustEligible(tx) ||
      isInstitutionalAvaxFeedCandidate(tx, hydrated, pairCounts),
  );
  const feedLimit = Math.max(MIN_FEED_ENTRIES * 2, 10);
  const scored = eligible
    .map((tx) => ({
      ...tx,
      feedIntent: classifyFeedIntent(tx, hydrated, pairCounts),
      feedSignalScore: getFeedSignalScore(tx, hydrated, pairCounts),
      heroFlowWeight: getHeroFlowQualityWeight(tx, hydrated, pairCounts),
    }))
      .filter(
        (tx) =>
          tx.feedIntent?.includeInWhaleFeed ||
          isHeroBackfillFeedCandidate(tx, hydrated, pairCounts) ||
          isInstitutionalAvaxFeedBackfillCandidate(tx, hydrated, pairCounts),
      )
    .filter((tx) => !isOperationalExchangeRouteForFeed(tx, hydrated, pairCounts));
  const primary = scored.filter((tx) => tx.feedIntent?.includeInWhaleFeed && tx.feedSignalScore >= 32);
    const fallback = scored.filter(
      (tx) =>
        !primary.some((item) => getFeedEventKey(item) === getFeedEventKey(tx)) &&
        (isHeroBackfillFeedCandidate(tx, hydrated, pairCounts) ||
          isInstitutionalAvaxFeedBackfillCandidate(tx, hydrated, pairCounts)),
    );
  const limitedExchangeRoutes = scored
    .filter(
      (tx) =>
        !primary.some((item) => getFeedEventKey(item) === getFeedEventKey(tx)) &&
        !fallback.some((item) => getFeedEventKey(item) === getFeedEventKey(tx)) &&
        isLimitedExchangeRouteFeedCandidate(tx, hydrated, pairCounts),
    )
    .sort(compareFeedCandidateEvents)
    .slice(0, 2);
  const limitedStablecoinSignals = hydrated
    .filter(
      (tx) =>
        !primary.some((item) => getFeedEventKey(item) === getFeedEventKey(tx)) &&
        !fallback.some((item) => getFeedEventKey(item) === getFeedEventKey(tx)) &&
        !limitedExchangeRoutes.some((item) => getFeedEventKey(item) === getFeedEventKey(tx)) &&
        isLimitedStablecoinFeedCandidate(tx, hydrated, pairCounts),
    )
    .map((tx) => ({
      ...tx,
      feedIntent: {
        category: "stablecoin_whale_capital",
        includeInWhaleFeed: true,
        scoreMultiplier: 0.62,
        reasons: ["large stablecoin movement tied to verified whale context"],
      },
      feedSignalScore: Math.max(
        34,
        Math.min(58, Math.round((tx.usdValue || 0) / 25000)),
      ),
      heroFlowWeight: getHeroFlowQualityWeight(tx, hydrated, pairCounts),
    }))
    .sort(compareFeedCandidateEvents)
    .slice(0, 2);
  
    return selectTimeframeFeedCandidates(
      dedupeTransfers([
        ...primary,
        ...fallback,
        ...limitedExchangeRoutes,
        ...limitedStablecoinSignals,
      ]),
      options.timeframe,
      feedLimit,
      options.nowMs,
    );
  }

function selectTimeframeFeedCandidates(candidates, timeframe = "24h", limit = FEED_STREAM_LIMIT, nowMs = Date.now()) {
  const normalizedTimeframe = resolveTimeframe(timeframe);
  const baseSorted = candidates.sort(compareFeedCandidateEvents);
  const allowedWindowRank = getAllowedFeedWindowRank(normalizedTimeframe);
  if (normalizedTimeframe === "24h") {
    return selectRecentBalancedFeed(
      baseSorted.filter((event) => getTimeframeFeedWindowRank(event, normalizedTimeframe, nowMs) === 0),
      limit,
    )
      .map((event, index) =>
        withFeedWindowRankOnly(event, getTimeframeFeedWindowRank(event, normalizedTimeframe, nowMs), index),
      );
  }

  const timeframePool = baseSorted
    .filter((event) => getTimeframeFeedWindowRank(event, normalizedTimeframe, nowMs) <= allowedWindowRank);

  return selectBalancedTimeframeFeed(dedupeTransfers(timeframePool), normalizedTimeframe, limit, nowMs)
    .map((event, index) =>
      withFeedWindowRank(event, getTimeframeFeedWindowRank(event, normalizedTimeframe, nowMs), index),
    );
}

function selectRecentBalancedFeed(events = [], limit = FEED_STREAM_LIMIT) {
  if (!events.length) {
    return [];
  }

  const selected = [];
  const selectedKeys = new Set();
  const recentSignals = [...events]
    .filter((event) => getFeedIntentPriority(event) >= 4)
    .sort((a, b) => getEventTimestamp(b) - getEventTimestamp(a));

  addFeedSelections(selected, selectedKeys, recentSignals, Math.min(2, limit));
  addFeedSelections(selected, selectedKeys, [...events].sort(compareFeedCandidateEvents), limit);

  return applyFeedDensityCaps(selected, events, limit).slice(0, limit);
}

function selectBalancedTimeframeFeed(events = [], timeframe = "24h", limit = FEED_STREAM_LIMIT, nowMs = Date.now()) {
  if (!events.length) {
    return [];
  }

  const buckets = getFeedAgeBuckets(timeframe);
  if (!buckets.length) {
    return events.sort(compareFeedCandidateEvents).slice(0, limit);
  }

  const selected = [];
  const selectedKeys = new Set();
  const primaryWindowEvents = events.filter(
    (event) => getTimeframeFeedWindowRank(event, timeframe, nowMs) === 0,
  );
  const anchorPool = primaryWindowEvents.length ? primaryWindowEvents : events;
  const bucketed = buckets.map((bucket) => ({
    ...bucket,
    events: events
      .filter((event) => {
        const ageMs = nowMs - getEventTimestamp(event);
        return Number.isFinite(ageMs) && ageMs >= bucket.minMs && ageMs < bucket.maxMs;
      })
      .sort(compareFeedBucketEvents),
  }));

  addFeedSelections(
    selected,
    selectedKeys,
    [...anchorPool].sort(compareFeedPowerEvents),
    Math.min(1, limit),
  );

  while (selected.length < limit) {
    let addedThisRound = false;
    for (const bucket of bucketed) {
      if (selected.length >= limit) {
        break;
      }

      const nextEvent = bucket.events.find((event) => !selectedKeys.has(getFeedEventKey(event)));
      if (nextEvent) {
        addFeedSelections(selected, selectedKeys, [nextEvent], limit);
        addedThisRound = true;
      }
    }

    if (!addedThisRound) {
      break;
    }
  }

  if (selected.length < limit) {
    addFeedSelections(selected, selectedKeys, [...events].sort(compareFeedPowerEvents), limit);
  }

  return applyFeedDensityCaps(selected, events, limit).slice(0, limit);
}

function applyFeedDensityCaps(selected = [], fallbackPool = [], limit = FEED_STREAM_LIMIT) {
  const capped = [];
  const skipped = [];
  const seenKeys = new Set();
  const groupCounts = new Map();
  const targetMinimum = Math.min(MIN_FEED_ENTRIES, limit, selected.length || fallbackPool.length);

  for (const event of selected) {
    const key = getFeedEventKey(event);
    if (seenKeys.has(key)) {
      continue;
    }

    const group = getFeedDensityGroup(event);
    const cap = group ? FEED_DENSITY_CAPS[group] : null;
    const currentCount = group ? groupCounts.get(group) || 0 : 0;
    if (group && Number.isFinite(cap) && currentCount >= cap) {
      skipped.push(event);
      continue;
    }

    capped.push(event);
    seenKeys.add(key);
    if (group) {
      groupCounts.set(group, currentCount + 1);
    }
  }

  const refill = (events, respectCaps = true) => {
    for (const event of events) {
      if (capped.length >= limit) {
        break;
      }

      const key = getFeedEventKey(event);
      if (seenKeys.has(key)) {
        continue;
      }

      const group = getFeedDensityGroup(event);
      const cap = group ? FEED_DENSITY_CAPS[group] : null;
      const currentCount = group ? groupCounts.get(group) || 0 : 0;
      if (respectCaps && group && Number.isFinite(cap) && currentCount >= cap) {
        continue;
      }

      capped.push(event);
      seenKeys.add(key);
      if (group) {
        groupCounts.set(group, currentCount + 1);
      }
    }
  };

  if (capped.length < targetMinimum) {
    refill(skipped, false);
  }

  refill([...fallbackPool].sort(compareFeedCandidateEvents), true);

  if (capped.length < targetMinimum) {
    refill([...fallbackPool].sort(compareFeedCandidateEvents), false);
  }

  return capped;
}

function addFeedSelections(selected, selectedKeys, candidates, limit) {
  for (const event of candidates) {
    if (selected.length >= limit) {
      break;
    }

    const key = getFeedEventKey(event);
    if (selectedKeys.has(key)) {
      continue;
    }

    selected.push(event);
    selectedKeys.add(key);
  }
}

function getFeedAgeBuckets(timeframe = "24h") {
  const dayMs = 24 * 60 * 60 * 1000;
  if (timeframe === "7d") {
    return [
      { minMs: dayMs, maxMs: 2 * dayMs },
      { minMs: 2 * dayMs, maxMs: 3 * dayMs },
      { minMs: 3 * dayMs, maxMs: 5 * dayMs },
      { minMs: 5 * dayMs, maxMs: 7 * dayMs + 1 },
    ];
  }

  if (timeframe === "30d") {
    const thirtyDayMinMs = THIRTY_DAY_FEED_MIN_AGE_DAYS * dayMs;
    return [
      { minMs: thirtyDayMinMs, maxMs: 14 * dayMs },
      { minMs: 14 * dayMs, maxMs: 21 * dayMs },
      { minMs: 21 * dayMs, maxMs: 30 * dayMs + 1 },
    ];
  }

  return [];
}

function getAllowedFeedWindowRank(timeframe = "24h") {
  return timeframe === "30d" ? 1 : 0;
}

function compareFeedPowerEvents(a, b) {
  return (
    getFeedIntentPriority(b) - getFeedIntentPriority(a) ||
    getFeedAssetPriority(b) - getFeedAssetPriority(a) ||
    (b.usdValue || 0) - (a.usdValue || 0) ||
    (b.feedSignalScore || 0) - (a.feedSignalScore || 0) ||
    getEventTimestamp(b) - getEventTimestamp(a)
  );
}

function compareFeedBucketEvents(a, b) {
  return (
    getFeedIntentPriority(b) - getFeedIntentPriority(a) ||
    getFeedAssetPriority(b) - getFeedAssetPriority(a) ||
    getEventTimestamp(b) - getEventTimestamp(a) ||
    (b.usdValue || 0) - (a.usdValue || 0) ||
    (b.feedSignalScore || 0) - (a.feedSignalScore || 0)
  );
}

function getFeedDensityGroup(event = {}) {
  const type = String(event.type || event.label || event.feedIntent?.category || "").toLowerCase();
  if (isStableAsset(event.asset) && type.includes("stablecoin")) {
    return "stablecoin";
  }
  if (type.includes("treasury")) {
    return "treasury";
  }
  if (type.includes("exchange movement")) {
    return "exchangeMovement";
  }
  return null;
}

function getFeedIntentPriority(event = {}) {
  const type = String(event.type || event.label || event.feedIntent?.category || "").toLowerCase();
  if (type.includes("accumulation") || type.includes("whale_positioning")) {
    return 6;
  }
  if (type.includes("distribution")) {
    return 6;
  }
  if (type.includes("whale transfer") || type.includes("whale_conviction")) {
    return 4;
  }
  if (type.includes("exchange")) {
    return 3;
  }
  if (type.includes("stablecoin") || type.includes("institutional_rotation")) {
    return 2;
  }
  return 1;
}

function withFeedWindowRank(event, feedWindowRank, feedDisplayRank) {
  return {
    ...event,
    feedWindowRank,
    feedDisplayRank: Number.isFinite(feedDisplayRank) ? feedDisplayRank : event.feedDisplayRank,
  };
}

function withFeedWindowRankOnly(event, feedWindowRank, feedDisplayRank) {
  const { feedDisplayRank: _feedDisplayRank, ...rest } = event;
  return {
    ...rest,
    feedWindowRank,
    feedDisplayRank: Number.isFinite(feedDisplayRank) ? feedDisplayRank : undefined,
  };
}

function getTimeframeFeedWindowRank(event, timeframe = "24h", nowMs = Date.now()) {
  const ageMs = nowMs - getEventTimestamp(event);
  const dayMs = 24 * 60 * 60 * 1000;

  if (!Number.isFinite(ageMs) || ageMs < 0) {
    return Number.MAX_SAFE_INTEGER;
  }

  if (timeframe === "7d") {
    return ageMs >= dayMs && ageMs < 7 * dayMs ? 0 : 1;
  }

  if (timeframe === "30d") {
    if (ageMs >= THIRTY_DAY_FEED_MIN_AGE_DAYS * dayMs && ageMs < 30 * dayMs) {
      return 0;
    }
    if (ageMs >= 5 * dayMs && ageMs < THIRTY_DAY_FEED_MIN_AGE_DAYS * dayMs) {
      return 1;
    }
    return 2;
  }

  return ageMs < dayMs ? 0 : 1;
}

function compareFeedCandidateEvents(a, b) {
  return (
    getFeedIntentPriority(b) - getFeedIntentPriority(a) ||
    getFeedAssetPriority(b) - getFeedAssetPriority(a) ||
    (b.usdValue || 0) - (a.usdValue || 0) ||
    (b.feedSignalScore || 0) - (a.feedSignalScore || 0) ||
    getEventTimestamp(b) - getEventTimestamp(a)
  );
}

function isHeroBackfillFeedCandidate(transfer, allTransfers = [], pairCounts = null) {
  if (!isFeedTrustEligible(transfer) || !isLiveFeedAsset(transfer.asset)) {
    return false;
  }

  const fromLabel = getTransferLabel(transfer.from, transfer.fromEntity, allTransfers);
  const toLabel = getTransferLabel(transfer.to, transfer.toEntity, allTransfers);
  const fromRole = getBehaviorRole(transfer, "from", fromLabel);
  const toRole = getBehaviorRole(transfer, "to", toLabel);
  const pairCount =
    pairCounts?.get(getTransferPairKey(transfer)) ||
    (allTransfers.length ? buildTransferPairCounts(allTransfers).get(getTransferPairKey(transfer)) : 1) ||
    1;
  const sameEntity =
    fromLabel.label &&
    toLabel.label &&
    !["Unknown Wallet", "Unknown Whale", "Smart Wallet"].includes(fromLabel.label) &&
    fromLabel.label === toLabel.label;
  const fromPrivateWhale = isPrivateVerifiedWhale(transfer.whaleQualification?.from);
  const toPrivateWhale = isPrivateVerifiedWhale(transfer.whaleQualification?.to);
  const avaxAsset = isAvaxAsset(transfer.asset);
  const hasPrivateWhaleSide = fromPrivateWhale || toPrivateWhale;
  const hasTreasurySide = fromRole === "treasury" || toRole === "treasury";
  const highConvictionType = isHighConvictionLiveFeedType(transfer);
  const heroFlowWeight =
    transfer.heroFlowWeight ??
    getHeroFlowQualityWeight(transfer, allTransfers, pairCounts || buildTransferPairCounts(allTransfers));

  if (sameEntity || pairCount >= 6 || heroFlowWeight <= 0) {
    return false;
  }

  return Boolean(
    transfer.usdValue * heroFlowWeight >= whaleThresholdUsd * 0.1 &&
      (hasPrivateWhaleSide || (avaxAsset && hasTreasurySide) || (avaxAsset && highConvictionType)),
  );
}

function isHighConvictionLiveFeedType(transfer = {}) {
  const type = String(transfer.type || transfer.label || "").toLowerCase();
  return (
    type.includes("accumulation") ||
    type.includes("distribution") ||
    type.includes("whale transfer") ||
    type.includes("treasury")
  );
}

  function isInstitutionalAvaxFeedBackfillCandidate(transfer, allTransfers = [], pairCounts = null) {
  if (!isInstitutionalAvaxFeedCandidate(transfer, allTransfers, pairCounts)) {
    return false;
  }

  const fromLabel = getTransferLabel(transfer.from, transfer.fromEntity, allTransfers);
  const toLabel = getTransferLabel(transfer.to, transfer.toEntity, allTransfers);
  const fromRole = getBehaviorRole(transfer, "from", fromLabel);
  const toRole = getBehaviorRole(transfer, "to", toLabel);
  const hasTreasurySide = fromRole === "treasury" || toRole === "treasury";
  const hasPrivateWhaleSide =
    isPrivateVerifiedWhale(transfer.whaleQualification?.from) ||
    isPrivateVerifiedWhale(transfer.whaleQualification?.to);

  return Boolean(
    transfer.feedIntent?.includeInWhaleFeed ||
      isHighConvictionLiveFeedType(transfer) ||
      hasTreasurySide ||
      hasPrivateWhaleSide,
    );
  }

  function isLimitedExchangeRouteFeedCandidate(transfer, allTransfers = [], pairCounts = null) {
    if (!isInstitutionalAvaxFeedCandidate(transfer, allTransfers, pairCounts)) {
      return false;
    }

    const fromLabel = getTransferLabel(transfer.from, transfer.fromEntity, allTransfers);
    const toLabel = getTransferLabel(transfer.to, transfer.toEntity, allTransfers);
    const fromRole = getBehaviorRole(transfer, "from", fromLabel);
    const toRole = getBehaviorRole(transfer, "to", toLabel);
    const pairCount =
      pairCounts?.get(getTransferPairKey(transfer)) ||
      (allTransfers.length ? buildTransferPairCounts(allTransfers).get(getTransferPairKey(transfer)) : 1) ||
      1;
    const sameEntity =
      fromLabel.label &&
      toLabel.label &&
      !["Unknown Wallet", "Unknown Whale", "Smart Wallet"].includes(fromLabel.label) &&
      fromLabel.label === toLabel.label;
    const oneExchangeSide =
      (fromRole === "exchange" && toRole !== "exchange") ||
      (toRole === "exchange" && fromRole !== "exchange");

    return Boolean(
      isAvaxAsset(transfer.asset) &&
        transfer.usdValue >= Math.max(whaleThresholdUsd * 2, 100000) &&
        oneExchangeSide &&
        !sameEntity &&
        pairCount <= 2 &&
        !isInfrastructureIdentity(transfer.fromIdentity) &&
        !isInfrastructureIdentity(transfer.toIdentity),
    );
  }

  function isOperationalExchangeRouteForFeed(transfer, allTransfers = [], pairCounts = null) {
    if (!isAvaxAsset(transfer.asset)) {
      return false;
    }

    const fromLabel = getTransferLabel(transfer.from, transfer.fromEntity, allTransfers);
    const toLabel = getTransferLabel(transfer.to, transfer.toEntity, allTransfers);
    const fromRole = getBehaviorRole(transfer, "from", fromLabel);
    const toRole = getBehaviorRole(transfer, "to", toLabel);
    const pairCount =
      pairCounts?.get(getTransferPairKey(transfer)) ||
      (allTransfers.length ? buildTransferPairCounts(allTransfers).get(getTransferPairKey(transfer)) : 1) ||
      1;
    const sameEntity =
      fromLabel.label &&
      toLabel.label &&
      !["Unknown Wallet", "Unknown Whale", "Smart Wallet"].includes(fromLabel.label) &&
      fromLabel.label === toLabel.label;
    const exchangeMovement = String(transfer.type || transfer.label || "").toLowerCase().includes("exchange");
    const hasPrivateWhaleSide =
      isPrivateVerifiedWhale(transfer.whaleQualification?.from) ||
      isPrivateVerifiedWhale(transfer.whaleQualification?.to);
    const hasTreasurySide = fromRole === "treasury" || toRole === "treasury";

    return Boolean(
      exchangeMovement &&
        !hasPrivateWhaleSide &&
        !hasTreasurySide &&
        (sameEntity || (fromRole === "exchange" && toRole === "exchange") || pairCount >= 3),
    );
  }

  function isLimitedStablecoinFeedCandidate(transfer, allTransfers = [], pairCounts = null) {
    if (
      !["USDT", "USDC"].includes(normalizeHeroCompositionAsset(transfer.asset)) ||
      transfer.usdValue < MIN_STABLECOIN_FEED_USD ||
      !transfer.hash ||
      !transfer.from ||
      !transfer.to ||
      isZeroAddress(transfer.from) ||
      isZeroAddress(transfer.to)
    ) {
      return false;
    }

    const fromLabel = getTransferLabel(transfer.from, transfer.fromEntity, allTransfers);
    const toLabel = getTransferLabel(transfer.to, transfer.toEntity, allTransfers);
    const fromRole = getBehaviorRole(transfer, "from", fromLabel);
    const toRole = getBehaviorRole(transfer, "to", toLabel);
    const fromPrivateWhale = isPrivateVerifiedWhale(transfer.whaleQualification?.from);
    const toPrivateWhale = isPrivateVerifiedWhale(transfer.whaleQualification?.to);
    const hasWhaleContext =
      hasStablecoinFeedWhaleContext(transfer.whaleQualification?.from) ||
      hasStablecoinFeedWhaleContext(transfer.whaleQualification?.to);
    const pairCount =
      pairCounts?.get(getTransferPairKey(transfer)) ||
      (allTransfers.length ? buildTransferPairCounts(allTransfers).get(getTransferPairKey(transfer)) : 1) ||
      1;
    const sameEntity =
      fromLabel.label &&
      toLabel.label &&
      !["Unknown Wallet", "Unknown Whale", "Smart Wallet"].includes(fromLabel.label) &&
      fromLabel.label === toLabel.label;
    const exchangeToExchange = fromRole === "exchange" && toRole === "exchange";
    const fromStats = getAddressFlowStats(transfer.from, allTransfers);
    const toStats = getAddressFlowStats(transfer.to, allTransfers);
    const operationalProfile =
      hasOperationalAddressProfile(fromStats) || hasOperationalAddressProfile(toStats);

    return Boolean(
      hasWhaleContext &&
        (fromPrivateWhale || toPrivateWhale) &&
        !exchangeToExchange &&
        !sameEntity &&
        pairCount <= 2 &&
        !operationalProfile &&
        !isInfrastructureIdentity(transfer.fromIdentity) &&
        !isInfrastructureIdentity(transfer.toIdentity),
    );
  }
  
  function isInstitutionalAvaxFeedCandidate(transfer, allTransfers = [], pairCounts = null) {
  if (!isAvaxAsset(transfer.asset) || !transfer.hash || !transfer.from || !transfer.to) {
    return false;
  }

  if (
    transfer.usdValue < whaleThresholdUsd ||
    isZeroAddress(transfer.from) ||
    isZeroAddress(transfer.to) ||
    isInfrastructureIdentity(transfer.fromIdentity) ||
    isInfrastructureIdentity(transfer.toIdentity)
  ) {
    return false;
  }

  const fromLabel = getTransferLabel(transfer.from, transfer.fromEntity, allTransfers);
  const toLabel = getTransferLabel(transfer.to, transfer.toEntity, allTransfers);
  const fromRole = getBehaviorRole(transfer, "from", fromLabel);
  const toRole = getBehaviorRole(transfer, "to", toLabel);
  const pairCount =
    pairCounts?.get(getTransferPairKey(transfer)) ||
    (allTransfers.length ? buildTransferPairCounts(allTransfers).get(getTransferPairKey(transfer)) : 1) ||
    1;
  const sameEntity =
    fromLabel.label &&
    toLabel.label &&
    !["Unknown Wallet", "Unknown Whale", "Smart Wallet"].includes(fromLabel.label) &&
    fromLabel.label === toLabel.label;

  if (sameEntity || pairCount >= 6) {
    return false;
  }

  return (
    ["exchange", "treasury", "market_maker"].includes(fromRole) ||
    ["exchange", "treasury", "market_maker"].includes(toRole)
  );
}

function isFeedTrustEligible(transfer) {
  if (!isLiveFeedAsset(transfer.asset)) {
    return false;
  }

  const fromPrivateWhale = isPrivateVerifiedWhale(transfer.whaleQualification?.from);
  const toPrivateWhale = isPrivateVerifiedWhale(transfer.whaleQualification?.to);
  const fromExchangeBackedFlowWhale = isExchangeBackedFlowWhale(transfer, "from");
  const toExchangeBackedFlowWhale = isExchangeBackedFlowWhale(transfer, "to");
  const fromExchange =
    transfer.whaleQualification?.from?.isExchange ||
    transfer.fromIdentity?.isExchange ||
    transfer.fromIdentity?.entityType === "exchange";
  const toExchange =
    transfer.whaleQualification?.to?.isExchange ||
    transfer.toIdentity?.isExchange ||
    transfer.toIdentity?.entityType === "exchange";

  return Boolean(
    isVerifiedWhaleTransfer(transfer) &&
      transfer.hash &&
      transfer.from &&
      transfer.to &&
      !isZeroAddress(transfer.from) &&
      !isZeroAddress(transfer.to) &&
      !isInfrastructureIdentity(transfer.fromIdentity) &&
      !isInfrastructureIdentity(transfer.toIdentity) &&
      (fromPrivateWhale ||
        toPrivateWhale ||
        (fromExchange && (toPrivateWhale || toExchangeBackedFlowWhale)) ||
        (toExchange && (fromPrivateWhale || fromExchangeBackedFlowWhale))),
  );
}

function getFeedSignalScore(transfer, allTransfers = [], pairCounts = null) {
  if (!isFeedTrustEligible(transfer)) {
    return 0;
  }

  const intent = transfer.feedIntent || classifyFeedIntent(transfer, allTransfers, pairCounts);
  if (!intent.includeInWhaleFeed) {
    return 0;
  }

  const fromLabel = getTransferLabel(transfer.from, transfer.fromEntity, allTransfers);
  const toLabel = getTransferLabel(transfer.to, transfer.toEntity, allTransfers);
  const fromRole = getBehaviorRole(transfer, "from", fromLabel);
  const toRole = getBehaviorRole(transfer, "to", toLabel);
  const fromPrivateWhale = isPrivateVerifiedWhale(transfer.whaleQualification?.from);
  const toPrivateWhale = isPrivateVerifiedWhale(transfer.whaleQualification?.to);
  const fromExchangeBackedFlowWhale = isExchangeBackedFlowWhale(transfer, "from");
  const toExchangeBackedFlowWhale = isExchangeBackedFlowWhale(transfer, "to");
  const fromVerified = Boolean(transfer.whaleQualification?.from);
  const toVerified = Boolean(transfer.whaleQualification?.to);
  const avaxAsset = isAvaxAsset(transfer.asset);
  const stableAsset = isStableAsset(transfer.asset);
  const pairCount =
    pairCounts?.get(getTransferPairKey(transfer)) ||
    (allTransfers.length ? buildTransferPairCounts(allTransfers).get(getTransferPairKey(transfer)) : 1) ||
    1;
  const sameEntity =
    fromLabel.label &&
    toLabel.label &&
    !["Unknown Wallet", "Unknown Whale", "Smart Wallet"].includes(fromLabel.label) &&
    fromLabel.label === toLabel.label;

  if (sameEntity) {
    return 0;
  }

  let score = 0;

  if (avaxAsset && fromRole === "exchange" && (toPrivateWhale || toExchangeBackedFlowWhale)) {
    score += 100;
  } else if (avaxAsset && (fromPrivateWhale || fromExchangeBackedFlowWhale) && toRole === "exchange") {
    score += 100;
  } else if (avaxAsset && fromPrivateWhale && toPrivateWhale) {
    score += 90;
  } else if (avaxAsset && (fromPrivateWhale || toPrivateWhale || fromExchangeBackedFlowWhale || toExchangeBackedFlowWhale)) {
    score += 78;
  } else if (
    stableAsset &&
    (hasStablecoinFeedWhaleContext(transfer.whaleQualification?.from) ||
      hasStablecoinFeedWhaleContext(transfer.whaleQualification?.to))
  ) {
    score += transfer.usdValue >= whaleThresholdUsd * 2 ? 62 : 48;
  } else if (avaxAsset && fromVerified && toVerified) {
    score += 58;
  } else if ((fromRole === "exchange" || toRole === "exchange") && (fromVerified || toVerified)) {
    score += transfer.usdValue >= whaleThresholdUsd * 2 ? 44 : 34;
  }

  if (isBridgedAsset(transfer.asset) && (fromPrivateWhale || toPrivateWhale)) {
    score += 44;
  }

  if (transfer.usdValue >= whaleThresholdUsd * 10) {
    score += 18;
  } else if (transfer.usdValue >= whaleThresholdUsd * 3) {
    score += 10;
  } else if (transfer.usdValue >= whaleThresholdUsd) {
    score += 4;
  }

  if (pairCount >= 4) {
    score *= 0.35;
  } else if (pairCount >= 2) {
    score *= 0.7;
  }

  if (stableAsset && !fromPrivateWhale && !toPrivateWhale) {
    score *= 0.45;
  }

  score *= intent.scoreMultiplier;

  return Math.max(0, Math.round(score));
}

function classifyFeedIntent(transfer, allTransfers = [], pairCounts = null) {
  const fromLabel = getTransferLabel(transfer.from, transfer.fromEntity, allTransfers);
  const toLabel = getTransferLabel(transfer.to, transfer.toEntity, allTransfers);
  const fromRole = getBehaviorRole(transfer, "from", fromLabel);
  const toRole = getBehaviorRole(transfer, "to", toLabel);
  const fromPrivateWhale = isPrivateVerifiedWhale(transfer.whaleQualification?.from);
  const toPrivateWhale = isPrivateVerifiedWhale(transfer.whaleQualification?.to);
  const fromExchangeBackedFlowWhale = isExchangeBackedFlowWhale(transfer, "from");
  const toExchangeBackedFlowWhale = isExchangeBackedFlowWhale(transfer, "to");
  const fromExchange = fromRole === "exchange";
  const toExchange = toRole === "exchange";
  const avaxAsset = isAvaxAsset(transfer.asset);
  const stableAsset = isStableAsset(transfer.asset);
  const bridgedAsset = isBridgedAsset(transfer.asset);
  const pairCount =
    pairCounts?.get(getTransferPairKey(transfer)) ||
    (allTransfers.length ? buildTransferPairCounts(allTransfers).get(getTransferPairKey(transfer)) : 1) ||
    1;
  const fromAddressStats = getAddressFlowStats(transfer.from, allTransfers);
  const toAddressStats = getAddressFlowStats(transfer.to, allTransfers);
  const sameEntity =
    fromLabel.label &&
    toLabel.label &&
    !["Unknown Wallet", "Unknown Whale", "Smart Wallet"].includes(fromLabel.label) &&
    fromLabel.label === toLabel.label;
  const reasons = [];
  const operationalReasons = [];

  if (stableAsset) {
    return {
      category: "operational_routing",
      includeInWhaleFeed: false,
      scoreMultiplier: 0,
      reasons: ["stablecoin movement belongs in high-value activity"],
      pairCount,
    };
  }

  if (sameEntity) {
    operationalReasons.push("same-entity transfer");
  }

  if (fromExchange && toExchange) {
    operationalReasons.push("exchange treasury balancing");
  }

  if (pairCount >= 3) {
    operationalReasons.push("repetitive settlement pair");
  }

  if (stableAsset && (fromExchange || toExchange) && !fromPrivateWhale && !toPrivateWhale) {
    operationalReasons.push("operational stablecoin redistribution");
  }

  if (
    stableAsset &&
    (hasOperationalAddressProfile(fromAddressStats) || hasOperationalAddressProfile(toAddressStats))
  ) {
    operationalReasons.push("routing-loop stablecoin behavior");
  }

  if (
    (fromLabel.isInfrastructure || toLabel.isInfrastructure) ||
    transfer.fromIdentity?.isInfrastructure ||
    transfer.toIdentity?.isInfrastructure
  ) {
    operationalReasons.push("internal infra flow");
  }

  if (operationalReasons.length) {
    return {
      category: "operational_routing",
      includeInWhaleFeed: false,
      scoreMultiplier: 0,
      reasons: operationalReasons,
      pairCount,
    };
  }

  if (avaxAsset && fromExchange && (toPrivateWhale || toExchangeBackedFlowWhale)) {
    reasons.push("exchange to verified whale AVAX positioning");
    return makeFeedIntent("whale_positioning", reasons, 1.1, pairCount);
  }

  if (avaxAsset && (fromPrivateWhale || fromExchangeBackedFlowWhale) && toExchange) {
    reasons.push("verified whale to exchange AVAX positioning");
    return makeFeedIntent("whale_positioning", reasons, 1.1, pairCount);
  }

  if (avaxAsset && fromPrivateWhale && toPrivateWhale) {
    reasons.push("whale to whale AVAX positioning");
    return makeFeedIntent("whale_conviction", reasons, 1, pairCount);
  }

  if (avaxAsset && (fromPrivateWhale || toPrivateWhale || fromExchangeBackedFlowWhale || toExchangeBackedFlowWhale)) {
    reasons.push("meaningful AVAX/WAVAX positioning");
    return makeFeedIntent("whale_positioning", reasons, 0.95, pairCount);
  }

  if (stableAsset && (fromPrivateWhale || toPrivateWhale)) {
    const stablecoinWhale = fromPrivateWhale
      ? transfer.whaleQualification?.from
      : transfer.whaleQualification?.to;
    const privateSideStats = fromPrivateWhale ? fromAddressStats : toAddressStats;
    if (!hasStablecoinFeedWhaleContext(stablecoinWhale)) {
      return {
        category: "operational_routing",
        includeInWhaleFeed: false,
        scoreMultiplier: 0,
        reasons: ["insufficient AVAX whale context for stablecoin movement"],
        pairCount,
      };
    }

    if (hasOperationalAddressProfile(privateSideStats) || pairCount >= 2) {
      return {
        category: "operational_routing",
        includeInWhaleFeed: false,
        scoreMultiplier: 0,
        reasons: ["operational stablecoin scoring penalty"],
        pairCount,
      };
    }

    if (transfer.usdValue >= whaleThresholdUsd * 3) {
      reasons.push("high-confidence stablecoin deployment tied to verified whale");
      return makeFeedIntent("institutional_rotation", reasons, 0.72, pairCount);
    }

    return {
      category: "operational_routing",
      includeInWhaleFeed: false,
      scoreMultiplier: 0,
      reasons: ["low-conviction stablecoin routing"],
      pairCount,
    };
  }

  if (bridgedAsset && (fromPrivateWhale || toPrivateWhale) && transfer.usdValue >= whaleThresholdUsd * 2) {
    reasons.push("strong institutional capital rotation");
    return makeFeedIntent("institutional_rotation", reasons, 0.78, pairCount);
  }

  return {
    category: "low_signal",
    includeInWhaleFeed: false,
    scoreMultiplier: 0,
    reasons: ["not meaningful whale positioning"],
    pairCount,
  };
}

function makeFeedIntent(category, reasons, scoreMultiplier, pairCount) {
  return {
    category,
    includeInWhaleFeed: true,
    scoreMultiplier,
    reasons,
    pairCount,
  };
}

function getAddressFlowStats(address, transfers = []) {
  const normalized = address?.toLowerCase();
  const stats = {
    count: 0,
    stableCount: 0,
    uniqueCounterparties: new Set(),
    inCount: 0,
    outCount: 0,
  };

  if (!normalized) {
    return stats;
  }

  for (const transfer of transfers) {
    const from = transfer.from?.toLowerCase();
    const to = transfer.to?.toLowerCase();
    if (from !== normalized && to !== normalized) {
      continue;
    }

    stats.count += 1;
    if (isStableAsset(transfer.asset)) {
      stats.stableCount += 1;
    }

    if (from === normalized) {
      stats.outCount += 1;
      if (to) {
        stats.uniqueCounterparties.add(to);
      }
    }

    if (to === normalized) {
      stats.inCount += 1;
      if (from) {
        stats.uniqueCounterparties.add(from);
      }
    }
  }

  return stats;
}

function hasOperationalAddressProfile(stats) {
  return (
    stats.count >= 5 ||
    stats.uniqueCounterparties.size >= 4 ||
    (stats.stableCount >= 3 && stats.inCount > 0 && stats.outCount > 0)
  );
}

async function fetchHeroHolderAssetTransfers(holders, cutoffMs, avaxPriceUsd, timeframe) {
  if (!snowtraceApiKey) {
    return [];
  }

  const walletKey = holders
    .slice(0, 4)
    .map((holder) => holder.wallet.toLowerCase())
    .join(",");
  const cacheKey = `${timeframe}:${walletKey}`;
  const cached = heroAssetTransferCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.transfers;
  }

  const trackedAssets = TOKEN_ASSETS.filter((asset) =>
    ["USDC", "USDC.e", "USDT", "WAVAX"].includes(asset.symbol),
  );
  const transfers = [];

  const scans = holders.slice(0, 4).flatMap((holder) =>
    trackedAssets.map(async (asset) => ({
      asset,
      txs: await fetchSnowtraceTokenTxList(holder.wallet, asset).catch(() => []),
    })),
  );
  const results = await Promise.allSettled(scans);

  for (const result of results) {
    if (result.status !== "fulfilled") {
      continue;
    }

    const { asset, txs } = result.value;
    for (const tx of txs) {
        const normalized = normalizeSnowtraceTokenTransfer(tx, asset, avaxPriceUsd);
        if (!normalized) {
          continue;
        }

        const timestampMs = new Date(normalized.timestamp).getTime();
        if (
          timestampMs >= cutoffMs &&
          normalized.usdValue >= whaleThresholdUsd &&
          !isZeroAddress(normalized.from) &&
          !isZeroAddress(normalized.to)
        ) {
          transfers.push(normalized);
        }
      }
  }

  const deduped = dedupeTransfers(transfers);
  heroAssetTransferCache.set(cacheKey, {
    transfers: deduped,
    expiresAt: Date.now() + HERO_ASSET_TRANSFER_CACHE_MS,
  });

  return deduped;
}

function normalizeSnowtraceTokenTransfer(tx, asset, avaxPriceUsd) {
  const decimals = Number(tx.tokenDecimal || 18);
  const amount = Number(tx.value || 0) / 10 ** decimals;
  const price = getHeroAssetPrice(asset.symbol, avaxPriceUsd);
  const timestampMs = Number(tx.timeStamp) * 1000;

  if (
    tx.isError === "1" ||
    !tx.hash ||
    !Number.isFinite(amount) ||
    amount <= 0 ||
    !Number.isFinite(price) ||
    price <= 0 ||
    !Number.isFinite(timestampMs)
  ) {
    return null;
  }

  return {
    hash: tx.hash,
    from: tx.from || "",
    to: tx.to || "",
    fromEntity: "",
    toEntity: "",
    amount,
    usdValue: amount * price,
    timestamp: new Date(timestampMs).toISOString(),
    method: "token transfer",
    asset: asset.symbol,
    source: "snowtrace-holder-token-txlist",
  };
}

function getHeroAssetPrice(symbol, avaxPriceUsd) {
  if (["USDC", "USDT", "USDC.e", "DAI.e"].includes(symbol)) {
    return 1;
  }

  if (symbol === "WAVAX") {
    return Number.isFinite(avaxPriceUsd) ? avaxPriceUsd : 0;
  }

  return 0;
}

async function fetchSnowtraceTokenTxList(address, asset) {
  const url = new URL(snowtraceApiUrl);
  url.searchParams.set("module", "account");
  url.searchParams.set("action", "tokentx");
  url.searchParams.set("address", address);
  url.searchParams.set("contractaddress", asset.address);
  url.searchParams.set("startblock", "0");
  url.searchParams.set("endblock", "99999999");
  url.searchParams.set("page", "1");
  url.searchParams.set("offset", "100");
  url.searchParams.set("sort", "desc");
  url.searchParams.set("apikey", snowtraceApiKey);

  const response = await fetch(url, { signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS) });
  if (!response.ok) {
    return [];
  }

  const payload = await response.json();
  return Array.isArray(payload.result) ? payload.result : [];
}

async function fetchTokenAssetTransfers(config, cutoffMs, whaleThreshold) {
  const activeAssets = TOKEN_ASSETS.slice(0, config.assetLimit);
  const results = await Promise.allSettled(
    activeAssets.map(async (asset) => {
      const assetTransfers = await fetchTokenTransfers({
        tokenAddress: asset.address,
        pageSize: 100,
        pageLimit: config.transferPages,
        cutoffMs,
        candidateThresholdUsd: whaleThreshold,
        targetCandidates: Math.max(2, Math.ceil(config.targetCandidates / 3)),
        minPages: config.minTokenPages,
      });

      return { asset, transfers: assetTransfers };
    }),
  );
  const transfers = [];
  const warnings = [];

  for (const result of results) {
    if (result.status === "rejected") {
      warnings.push(result.reason?.message || "token scan failed");
      continue;
    }

    const { asset, transfers: assetTransfers } = result.value;
    transfers.push(...assetTransfers);
    const candidateCount = assetTransfers.filter((transfer) => {
        const decimals = transfer.erc20Token?.decimals || AVAX_DECIMALS;
        const amount = Number(transfer.value || 0) / 10 ** decimals;
        const tokenPrice = Number(transfer.erc20Token?.price?.value);
        const symbol = transfer.erc20Token?.symbol || asset.symbol;
        const stableFallback = ["USDC", "USDT", "DAI", "USDC.e", "DAI.e"].includes(symbol)
          ? 1
          : 0;
        const price = Number.isFinite(tokenPrice) && tokenPrice > 0 ? tokenPrice : stableFallback;
        return amount * price >= whaleThreshold;
    }).length;

    if (candidateCount === 0) {
      warnings.push(`${asset.symbol}: no qualifying transfers`);
    }
  }

  return { transfers, warnings };
}

async function fetchFocusedAvaxTransfers(config, cutoffMs, whaleThreshold) {
  const wavax = TOKEN_ASSETS.find((asset) => asset.symbol === "WAVAX");
  if (!wavax) {
    return [];
  }

  return fetchTokenTransfers({
    tokenAddress: wavax.address,
    pageSize: 100,
    pageLimit: Math.min(config.spotlightWavaxPages, 14),
    cutoffMs,
    candidateThresholdUsd: whaleThreshold,
    targetCandidates: 0,
    minPages: Math.min(3, config.spotlightWavaxPages),
  });
}

async function fetchRollingFocusedAvaxTransfers(cutoffMs, whaleThreshold) {
  if (Date.now() < rollingAvaxTransferCache.expiresAt) {
    return rollingAvaxTransferCache.transfers;
  }

  const cachedTransfers = rollingAvaxTransferCache.transfers || [];
  const transfers = await withTimeout(
    fetchFocusedAvaxTransfers(
      { ...TIMEFRAMES["24h"], spotlightWavaxPages: 120 },
      cutoffMs,
      whaleThreshold,
    ),
    ROLLING_AVAX_DISCOVERY_TIMEOUT_MS,
    cachedTransfers,
  );

  if (transfers.length) {
    rollingAvaxTransferCache = {
      transfers,
      expiresAt: Date.now() + whaleCacheMs,
    };
  }

  return transfers;
}

function getCachedPayload(timeframe, options = {}) {
  const cached = timeframeCache.get(timeframe);
  if (!cached || (!options.allowStale && Date.now() > cached.expiresAt)) {
    return null;
  }

  const hydratedPayload = enforceWhaleFeedHierarchy(
    timeframe,
    hydratePayloadFromStableCaches(cached.payload),
  );
  const isStale = Date.now() > cached.expiresAt;

  const movementSummary = reconcileMovementSummaryFloor(
    timeframe,
    hydratedPayload.movementSummary,
  );

  return {
    ...hydratedPayload,
    movementSummary,
    cached: true,
    stale: isStale,
  };
}

function hydratePayloadFromStableCaches(payload) {
  if (!payload) {
    return payload;
  }

  return {
    ...payload,
    topAvaxHolders: payload.topAvaxHolders?.length
      ? payload.topAvaxHolders
      : topHolderCache.holders,
    nativeAvaxWhales: payload.nativeAvaxWhales?.length
      ? payload.nativeAvaxWhales
      : nativeWhaleCache.holders,
    highValueActivity: payload.highValueActivity?.length
      ? payload.highValueActivity
      : highValueActivityCache.activity,
  };
}

function setCachedPayload(timeframe, payload) {
  const previous = timeframeCache.get(timeframe)?.payload;
  const stampedPayload = stampPayloadMovementSummary(payload);
  let reconciledPayload = previous
    ? reconcilePayloadRefresh(previous, stampedPayload, timeframe)
    : stampedPayload;
  reconciledPayload = enforceMovementSummaryHierarchy(timeframe, reconciledPayload);
  reconciledPayload = {
    ...reconciledPayload,
    movementSummary: reconcileMovementSummaryFloor(
      timeframe,
      reconciledPayload.movementSummary,
    ),
  };
  reconciledPayload = enforceWhaleFeedHierarchy(timeframe, reconciledPayload);
  const hasActivity =
    reconciledPayload.whales?.length ||
    reconciledPayload.highValueActivity?.length ||
    reconciledPayload.movementSummary?.usdValue > 0 ||
    reconciledPayload.topAvaxHolders?.length ||
    reconciledPayload.nativeAvaxWhales?.length;

  if (!hasActivity) {
    return previous || payload;
  }

  timeframeCache.set(timeframe, {
    payload: reconciledPayload,
    expiresAt: Date.now() + getPayloadCacheTtl(reconciledPayload),
  });
  propagateMovementSummaryFloor(timeframe, reconciledPayload.movementSummary);

  return reconciledPayload;
}

function enforceWhaleFeedHierarchy(timeframe, payload) {
  if (!payload) {
    return payload;
  }

  const currentWhales = Array.isArray(payload.whales)
    ? selectTimeframeFeedCandidates(payload.whales, timeframe, FEED_STREAM_LIMIT)
    : [];
  const normalizedPayload =
    currentWhales === payload.whales ? payload : { ...payload, whales: currentWhales };

  const floorWhales = getWhaleFeedFloor(timeframe);
  if (!floorWhales.length) {
    return normalizedPayload;
  }

  if (currentWhales.length >= MIN_FEED_ENTRIES) {
    return normalizedPayload;
  }

  const mergedWhales = selectTimeframeFeedCandidates(
    dedupeTransfers([...currentWhales, ...floorWhales]),
    timeframe,
    FEED_STREAM_LIMIT,
  );

  return mergedWhales.length > currentWhales.length
    ? { ...normalizedPayload, whales: mergedWhales }
    : normalizedPayload;
}

function getWhaleFeedFloor(timeframe) {
  if (timeframe === "7d") {
    const thirtyDayWhales = timeframeCache.get("30d")?.payload?.whales || [];
    return thirtyDayWhales.filter((event) => getTimeframeFeedWindowRank(event, "7d") === 0);
  }

  if (timeframe === "30d") {
    const sevenDayWhales = timeframeCache.get("7d")?.payload?.whales || [];
    return sevenDayWhales.filter(
      (event) => getTimeframeFeedWindowRank(event, "30d") <= getAllowedFeedWindowRank("30d"),
    );
  }

  return [];
}

function stampPayloadMovementSummary(payload) {
  if (!payload?.movementSummary) {
    return payload;
  }

  return {
    ...payload,
    movementSummary: {
      ...payload.movementSummary,
      aggregation: {
        ...(payload.movementSummary.aggregation || {}),
        committedAt: new Date().toISOString(),
      },
    },
  };
}

function getPayloadCacheTtl(payload) {
  const hasHolderLayer =
    payload.topAvaxHolders?.length && payload.nativeAvaxWhales?.length;
  const hasLiveLayer =
    hasUsableWhaleFeedPayload(payload) ||
    payload.highValueActivity?.length ||
    Number(payload.movementSummary?.usdValue || 0) > 0;

  return hasHolderLayer && hasLiveLayer ? whaleCacheMs : Math.min(5000, whaleCacheMs);
}

function hasUsableWhaleFeedPayload(payload) {
  return getUsableWhaleFeedCount(payload) >= MIN_FEED_ENTRIES;
}

function isThinWhaleFeedPayload(payload, timeframe = "24h") {
  const feedCount = getUsableWhaleFeedCount(payload, timeframe);
  return feedCount > 0 && feedCount < MIN_FEED_ENTRIES;
}

function getUsableWhaleFeedCount(payload, timeframe = null) {
  if (!Array.isArray(payload?.whales)) {
    return 0;
  }

  const candidates = timeframe
    ? selectTimeframeFeedCandidates(payload.whales, timeframe, FEED_STREAM_LIMIT)
    : payload.whales;

  return candidates.filter(isFeedEventUsable).length;
}

function reconcilePayloadRefresh(previous, next, timeframe = "24h") {
  return {
    ...previous,
    ...next,
    topAvaxHolders: reconcileHolderRefresh(
      previous.topAvaxHolders || [],
      next.topAvaxHolders || [],
      TOP_HOLDER_LIMIT,
    ),
    nativeAvaxWhales: reconcileHolderRefresh(
      previous.nativeAvaxWhales || [],
      next.nativeAvaxWhales || [],
      NATIVE_WHALE_LIMIT,
    ),
    whales: chooseWhaleFeed(previous.whales, next.whales, timeframe),
    highValueActivity: chooseActivityStream(
      previous.highValueActivity,
      next.highValueActivity,
    ),
    movementSummary: chooseSummary(previous.movementSummary, next.movementSummary),
    accumulationSummary: chooseSummary(previous.accumulationSummary, next.accumulationSummary),
  };
}

function chooseWhaleFeed(previousWhales = [], nextWhales = [], timeframe = "24h") {
  return mergeWhaleFeed(previousWhales, nextWhales, timeframe);
}

function mergeWhaleFeed(previousWhales = [], nextWhales = [], timeframe = "24h") {
  const merged = new Map();

  previousWhales
    .filter((event) => isFeedEventUsable(event) && isEventInFeedTimeframe(event, timeframe))
    .forEach((event) => {
      merged.set(getFeedEventKey(event), withCurrentFeedWindowRank(event, timeframe));
    });

  nextWhales
    .filter((event) => isFeedEventUsable(event) && isEventInFeedTimeframe(event, timeframe))
    .forEach((event) => {
      const eventKey = getFeedEventKey(event);
      merged.set(eventKey, {
        ...(merged.get(eventKey) || {}),
        ...withCurrentFeedWindowRank(event, timeframe),
      });
    });

  return [...merged.values()].sort(compareFeedEvents).slice(0, FEED_STREAM_LIMIT);
}

function isFeedEventUsable(event) {
  return Boolean(
    (event?.hash || (event?.from && event?.to && event?.timestamp)) &&
      isLiveFeedAsset(event?.asset),
  );
}

function getFeedEventKey(event) {
  return String(
    event.hash ||
      `${event.from || ""}-${event.to || ""}-${event.asset || ""}-${event.amount || ""}-${event.timestamp || ""}`,
  ).toLowerCase();
}

function compareFeedEvents(a, b) {
  return (
    getFeedWindowRank(a) - getFeedWindowRank(b) ||
    getFeedDisplayRank(a) - getFeedDisplayRank(b) ||
    getFeedAssetPriority(b) - getFeedAssetPriority(a) ||
    getEventTimestamp(b) - getEventTimestamp(a) ||
    (b.feedSignalScore || 0) - (a.feedSignalScore || 0) ||
    (b.score || 0) - (a.score || 0) ||
    (b.usdValue || 0) - (a.usdValue || 0)
  );
}

function getFeedWindowRank(event = {}) {
  return Number.isFinite(event.feedWindowRank)
    ? event.feedWindowRank
    : Number.MAX_SAFE_INTEGER;
}

function getFeedDisplayRank(event = {}) {
  return Number.isFinite(event.feedDisplayRank)
    ? event.feedDisplayRank
    : Number.MAX_SAFE_INTEGER;
}

function getFeedAssetPriority(event = {}) {
  if (isAvaxAsset(event.asset)) {
    return 4;
  }

  if (["BTC.b", "WETH.e"].includes(event.asset)) {
    return 3;
  }

  if (isStableAsset(event.asset)) {
    return 2;
  }

  return 1;
}

function getEventTimestamp(event) {
  const timestamp = new Date(event?.timestamp).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function isEventInFeedTimeframe(event, timeframe = "24h", nowMs = Date.now()) {
  return getTimeframeFeedWindowRank(event, resolveTimeframe(timeframe), nowMs) === 0;
}

function withCurrentFeedWindowRank(event, timeframe = "24h", nowMs = Date.now()) {
  if (resolveTimeframe(timeframe) === "24h") {
    return withFeedWindowRankOnly(
      event,
      getTimeframeFeedWindowRank(event, "24h", nowMs),
    );
  }

  return withFeedWindowRank(
    event,
    getTimeframeFeedWindowRank(event, resolveTimeframe(timeframe), nowMs),
    event.feedDisplayRank,
  );
}

function chooseActivityStream(previousActivity = [], nextActivity = []) {
  if (!nextActivity.length) {
    return previousActivity;
  }

  if (!previousActivity.length) {
    return nextActivity;
  }

  const newestPrevious = Math.max(
    ...previousActivity.map((item) => new Date(item.timestamp).getTime()).filter(Number.isFinite),
  );
  const newestNext = Math.max(
    ...nextActivity.map((item) => new Date(item.timestamp).getTime()).filter(Number.isFinite),
  );

  if (newestNext < newestPrevious) {
    return previousActivity;
  }

  if (nextActivity.length < previousActivity.length * 0.35) {
    return previousActivity;
  }

  return mergeActivityStream(previousActivity, nextActivity);
}

function mergeActivityStream(previousActivity = [], nextActivity = []) {
  const merged = new Map();
  for (const event of previousActivity.filter(isFeedEventUsable)) {
    merged.set(getFeedEventKey(event), event);
  }
  for (const event of nextActivity.filter(isFeedEventUsable)) {
    const key = getFeedEventKey(event);
    merged.set(key, {
      ...(merged.get(key) || {}),
      ...event,
    });
  }

  return [...merged.values()]
    .sort(compareActivityEvents)
    .slice(0, 18);
}

function compareActivityEvents(a, b) {
  return (
    getEventTimestamp(b) - getEventTimestamp(a) ||
    (b.usdValue || 0) - (a.usdValue || 0)
  );
}

function chooseSummary(previousSummary, nextSummary) {
  if (!nextSummary) {
    return previousSummary || nextSummary;
  }

  if (hasDifferentSummaryTimeframe(previousSummary, nextSummary)) {
    return nextSummary;
  }

  if (shouldRejectPartialMovementSummary(previousSummary, nextSummary)) {
    return {
      ...previousSummary,
      aggregation: {
        ...(previousSummary?.aggregation || {}),
        rejectedPartialOverwrite: true,
        rejectedAt: new Date().toISOString(),
        rejectedGenerationId: nextSummary?.aggregation?.generationId || null,
        rejectionReason: getMovementSummaryRejectionReason(
          previousSummary,
          nextSummary,
        ),
      },
    };
  }

  if (shouldRejectMovementSummaryRegression(previousSummary, nextSummary)) {
    return {
      ...previousSummary,
      aggregation: {
        ...(previousSummary?.aggregation || {}),
        rejectedRegressionOverwrite: true,
        rejectedAt: new Date().toISOString(),
        rejectedGenerationId: nextSummary?.aggregation?.generationId || null,
        rejectionReason: "same-timeframe-lower-aggregate",
      },
    };
  }

  const previousUsd = Number(previousSummary?.usdValue || 0);
  const nextUsd = Number(nextSummary?.usdValue || 0);
  const previousAssetCount = countSummaryAssets(previousSummary);
  const nextAssetCount = countSummaryAssets(nextSummary);

  if (
    previousUsd > 0 &&
    nextUsd > 0 &&
    nextUsd < previousUsd * 0.35 &&
    nextAssetCount < previousAssetCount
  ) {
    return previousSummary;
  }

  if (nextUsd > 0 || Number(nextSummary?.amount) > 0) {
    return nextSummary;
  }

  return previousSummary || nextSummary;
}

function shouldRejectMovementSummaryRegression(previousSummary, nextSummary) {
  if (!hasUsableMovementSummary(previousSummary) || !hasUsableMovementSummary(nextSummary)) {
    return false;
  }

  if (hasDifferentSummaryTimeframe(previousSummary, nextSummary)) {
    return false;
  }

  const previousUsd = Number(previousSummary.usdValue || 0);
  const nextUsd = Number(nextSummary.usdValue || 0);
  if (!previousUsd || !nextUsd || nextUsd >= previousUsd * 0.995) {
    return false;
  }

  if (isLegitimateMovementWindowRoll(previousSummary, nextSummary)) {
    return false;
  }

  return true;
}

function hasDifferentSummaryTimeframe(previousSummary, nextSummary) {
  return Boolean(
    previousSummary?.timeframe &&
      nextSummary?.timeframe &&
      previousSummary.timeframe !== nextSummary.timeframe,
  );
}

function shouldRejectPartialMovementSummary(previousSummary, nextSummary) {
  if (!hasUsableMovementSummary(previousSummary) || !hasUsableMovementSummary(nextSummary)) {
    return false;
  }

  if (hasDifferentSummaryTimeframe(previousSummary, nextSummary)) {
    return false;
  }

  const previousUsd = Number(previousSummary.usdValue || 0);
  const nextUsd = Number(nextSummary.usdValue || 0);
  const previousAssetCount = countSummaryAssets(previousSummary);
  const nextAssetCount = countSummaryAssets(nextSummary);
  const previousCompleteness = Number(previousSummary.aggregation?.completeness || 0);
  const nextCompleteness = Number(nextSummary.aggregation?.completeness || 0);
  const lostMajorAssets = getLostMajorSummaryAssets(previousSummary, nextSummary);

  if (isLegitimateMovementWindowRoll(previousSummary, nextSummary)) {
    return false;
  }

  if (nextCompleteness > 0 && previousCompleteness > 0 && nextCompleteness < previousCompleteness * 0.65) {
    return true;
  }

  if (previousAssetCount >= 2 && nextAssetCount < previousAssetCount && lostMajorAssets.length) {
    return nextUsd < previousUsd * 1.15;
  }

  if (previousUsd > 0 && nextUsd > 0 && nextUsd < previousUsd * 0.7 && nextAssetCount <= previousAssetCount) {
    return true;
  }

  return false;
}

function isLegitimateMovementWindowRoll(previousSummary, nextSummary) {
  if (!hasUsableMovementSummary(previousSummary) || !hasUsableMovementSummary(nextSummary)) {
    return false;
  }

  if (hasDifferentSummaryTimeframe(previousSummary, nextSummary)) {
    return false;
  }

  const previousUsd = Number(previousSummary.usdValue || 0);
  const nextUsd = Number(nextSummary.usdValue || 0);
  if (!previousUsd || !nextUsd || nextUsd >= previousUsd * 0.995) {
    return false;
  }

  if (!hasMovementWindowMetadata(previousSummary) || !hasMovementWindowMetadata(nextSummary)) {
    return false;
  }

  const previousCutoffMs = getSummaryIsoMs(previousSummary.aggregation?.cutoffAt);
  const nextCutoffMs = getSummaryIsoMs(nextSummary.aggregation?.cutoffAt);
  if (!previousCutoffMs || !nextCutoffMs || nextCutoffMs <= previousCutoffMs) {
    return false;
  }

  const previousCompleteness = Number(previousSummary.aggregation?.completeness || 0);
  const nextCompleteness = Number(nextSummary.aggregation?.completeness || 0);
  const completenessFloor =
    previousCompleteness > 0 ? Math.max(0.45, previousCompleteness * 0.72) : 0.45;
  if (nextCompleteness > 0 && nextCompleteness < completenessFloor) {
    return false;
  }

  const previousScoredCount = Number(previousSummary.aggregation?.scoredCount || previousSummary.count || 0);
  const nextScoredCount = Number(nextSummary.aggregation?.scoredCount || nextSummary.count || 0);
  if (previousScoredCount > 4 && nextScoredCount < previousScoredCount * 0.45) {
    return false;
  }

  const lostMajorAssets = getLostMajorSummaryAssets(previousSummary, nextSummary);
  if (lostMajorAssets.length && !hasMovementAgingEvidence(previousSummary, nextSummary)) {
    return false;
  }

  const dropRatio = nextUsd / previousUsd;
  if (dropRatio < 0.45 && !hasMovementAgingEvidence(previousSummary, nextSummary)) {
    return false;
  }

  return true;
}

function hasMovementWindowMetadata(summary) {
  return Boolean(
    summary?.aggregation?.cutoffAt &&
      summary?.aggregation?.builtAt &&
      summary?.aggregation?.source,
  );
}

function hasMovementAgingEvidence(previousSummary, nextSummary) {
  const previousOldestMs = getSummaryIsoMs(previousSummary?.aggregation?.oldestIncludedAt);
  const nextCutoffMs = getSummaryIsoMs(nextSummary?.aggregation?.cutoffAt);
  if (!previousOldestMs || !nextCutoffMs) {
    return false;
  }

  return previousOldestMs <= nextCutoffMs + 5 * 60 * 1000;
}

function getSummaryIsoMs(value) {
  const timestamp = new Date(value || 0).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function getMovementSummaryRejectionReason(previousSummary, nextSummary) {
  const previousAssetCount = countSummaryAssets(previousSummary);
  const nextAssetCount = countSummaryAssets(nextSummary);
  const lostMajorAssets = getLostMajorSummaryAssets(previousSummary, nextSummary);

  if (lostMajorAssets.length) {
    return `lost-major-assets:${lostMajorAssets.join(",")}`;
  }

  if (nextAssetCount < previousAssetCount) {
    return "asset-coverage-drop";
  }

  return "coverage-or-value-drop";
}

function getLostMajorSummaryAssets(previousSummary, nextSummary) {
  const previousAssets = previousSummary?.assets || {};
  const nextAssets = nextSummary?.assets || {};
  const previousUsd = Number(previousSummary?.usdValue || 0);

  if (!previousUsd) {
    return [];
  }

  return Object.entries(previousAssets)
    .filter(([, value]) => Number(value || 0) / previousUsd >= 0.08)
    .filter(([asset]) => Number(nextAssets?.[asset] || 0) <= 0)
    .map(([asset]) => asset);
}

function enforceMovementSummaryHierarchy(timeframe, payload) {
  if (!payload?.movementSummary) {
    return payload;
  }

  const floorSummary = getMovementSummaryFloor(timeframe);
  if (!floorSummary) {
    return payload;
  }

  const movementSummary = mergeMovementSummaryFloor(
    payload.movementSummary,
    floorSummary,
    timeframe,
  );

  return movementSummary === payload.movementSummary
    ? payload
    : { ...payload, movementSummary };
}

function getMovementSummaryFloor(timeframe) {
  return getShorterTimeframes(timeframe)
    .map((shorterTimeframe) => timeframeCache.get(shorterTimeframe)?.payload?.movementSummary)
    .filter(hasUsableMovementSummary)
    .sort((a, b) => Number(b.usdValue || 0) - Number(a.usdValue || 0))[0];
}

function propagateMovementSummaryFloor(timeframe, floorSummary) {
  if (!hasUsableMovementSummary(floorSummary)) {
    return;
  }

  for (const longerTimeframe of getLongerTimeframes(timeframe)) {
    const cached = timeframeCache.get(longerTimeframe);
    if (!cached?.payload?.movementSummary) {
      continue;
    }

    const movementSummary = mergeMovementSummaryFloor(
      cached.payload.movementSummary,
      floorSummary,
      longerTimeframe,
    );
    if (movementSummary === cached.payload.movementSummary) {
      continue;
    }

    const payload = {
      ...cached.payload,
      movementSummary,
    };
    timeframeCache.set(longerTimeframe, {
      ...cached,
      payload,
    });
    propagateMovementSummaryFloor(longerTimeframe, movementSummary);
  }
}

function mergeMovementSummaryFloor(summary, floorSummary, timeframe) {
  const sanitizedSummary = sanitizeMovementSummaryAssets(summary);
  const sanitizedFloorSummary = sanitizeMovementSummaryAssets(floorSummary);

  if (!hasUsableMovementSummary(sanitizedFloorSummary)) {
    return sanitizedSummary;
  }

  if (!hasUsableMovementSummary(sanitizedSummary)) {
    return {
      ...sanitizedFloorSummary,
      timeframe,
    };
  }

  const summaryUsd = Number(sanitizedSummary.usdValue || 0);
  const floorUsd = Number(sanitizedFloorSummary.usdValue || 0);
  if (summaryUsd >= floorUsd) {
    return sanitizedSummary;
  }

  if (isLegitimateMovementWindowRoll(sanitizedFloorSummary, sanitizedSummary)) {
    return {
      ...sanitizedSummary,
      aggregation: {
        ...(sanitizedSummary.aggregation || {}),
        acceptedWindowRoll: true,
        acceptedWindowRollAt: new Date().toISOString(),
        previousFloorUsdValue: floorUsd,
      },
    };
  }

  const assets = mergeMovementAssets(sanitizedSummary.assets, sanitizedFloorSummary.assets);
  const assetTotal = Object.values(assets).reduce(
    (sum, value) => sum + Number(value || 0),
    0,
  );

  return {
    ...sanitizedSummary,
    timeframe,
    usdValue: Math.max(summaryUsd, floorUsd, assetTotal),
    avaxEquivalent: Math.max(
      Number(sanitizedSummary.avaxEquivalent || 0),
      Number(sanitizedFloorSummary.avaxEquivalent || 0),
    ),
    count: Math.max(Number(sanitizedSummary.count || 0), Number(sanitizedFloorSummary.count || 0)),
    assets,
    lastSeenAt: getLatestIsoTimestamp(sanitizedSummary.lastSeenAt, sanitizedFloorSummary.lastSeenAt),
    aggregation: {
      ...(sanitizedSummary.aggregation || {}),
      floorMerged: true,
      floorSourceTimeframe: sanitizedFloorSummary.timeframe || null,
      floorMergedAt: new Date().toISOString(),
      floorGenerationId: sanitizedFloorSummary.aggregation?.generationId || null,
      assetCount: countSummaryAssets({ assets }),
    },
  };
}

function mergeMovementAssets(summaryAssets = {}, floorAssets = {}) {
  const assets = sanitizeMovementAssets(summaryAssets);
  for (const [asset, value] of Object.entries(floorAssets || {})) {
    const normalizedAsset = normalizeHeroCompositionAsset(asset);
    if (!isHeroCompositionAsset(normalizedAsset)) {
      continue;
    }
    assets[normalizedAsset] = Math.max(
      Number(assets[normalizedAsset] || 0),
      Number(value || 0),
    );
  }
  return assets;
}

function reconcileMovementSummaryFloor(timeframe, summary) {
  if (!hasUsableMovementSummary(summary)) {
    return summary;
  }

  const now = Date.now();
  const cached = movementSummaryFloorCache.get(timeframe);
  const floorSummary =
    cached && now < cached.expiresAt ? sanitizeMovementSummaryAssets(cached.summary) : null;
  const normalizedSummary = {
    ...sanitizeMovementSummaryAssets(summary),
    timeframe,
  };

  if (
    hasUsableMovementSummary(floorSummary) &&
    !hasDifferentSummaryTimeframe(floorSummary, normalizedSummary)
  ) {
    const floorUsd = Number(floorSummary.usdValue || 0);
    const nextUsd = Number(normalizedSummary.usdValue || 0);

    if (floorUsd > nextUsd * 1.005) {
      if (isLegitimateMovementWindowRoll(floorSummary, normalizedSummary)) {
        const acceptedSummary = {
          ...normalizedSummary,
          aggregation: {
            ...(normalizedSummary.aggregation || {}),
            acceptedWindowRoll: true,
            acceptedWindowRollAt: new Date(now).toISOString(),
            previousFloorUsdValue: floorUsd,
          },
        };
        movementSummaryFloorCache.set(timeframe, {
          summary: acceptedSummary,
          expiresAt: now + getMovementSummaryFloorTtl(timeframe),
        });
        persistMovementSummaryFloorCache();
        return acceptedSummary;
      }

      const mergedSummary = mergeMovementSummaryFloor(
        normalizedSummary,
        floorSummary,
        timeframe,
      );
      const stabilizedSummary = {
        ...mergedSummary,
        aggregation: {
          ...(mergedSummary.aggregation || {}),
          floorStabilized: true,
          floorStabilizedAt: new Date(now).toISOString(),
          floorStableUsdValue: floorUsd,
          rejectedUsdValue: nextUsd,
          rejectedGenerationId:
            normalizedSummary.aggregation?.generationId || null,
        },
      };

      movementSummaryFloorCache.set(timeframe, {
        summary: stabilizedSummary,
        expiresAt: now + getMovementSummaryFloorTtl(timeframe),
      });
      persistMovementSummaryFloorCache();

      return stabilizedSummary;
    }
  }

  movementSummaryFloorCache.set(timeframe, {
    summary: normalizedSummary,
    expiresAt: now + getMovementSummaryFloorTtl(timeframe),
  });
  persistMovementSummaryFloorCache();

  return normalizedSummary;
}

function getMovementSummaryFloorTtl(timeframe) {
  return MOVEMENT_SUMMARY_FLOOR_TTL_MS[timeframe] || 60 * 60 * 1000;
}

function hydrateMovementSummaryFloorCache() {
  try {
    if (!fs.existsSync(MOVEMENT_SUMMARY_FLOOR_CACHE_FILE)) {
      return;
    }

    const parsed = JSON.parse(
      fs.readFileSync(MOVEMENT_SUMMARY_FLOOR_CACHE_FILE, "utf8"),
    );
    const now = Date.now();

    for (const [timeframe, entry] of Object.entries(parsed || {})) {
      if (
        entry?.expiresAt > now &&
        hasUsableMovementSummary(entry.summary) &&
        hasMovementWindowMetadata(entry.summary)
      ) {
        movementSummaryFloorCache.set(timeframe, entry);
      }
    }
  } catch (error) {
    console.warn("Hero movement floor cache hydrate failed:", error.message);
  }
}

function persistMovementSummaryFloorCache() {
  try {
    const now = Date.now();
    const snapshot = {};

    for (const [timeframe, entry] of movementSummaryFloorCache.entries()) {
      if (
        entry?.expiresAt > now &&
        hasUsableMovementSummary(entry.summary)
      ) {
        snapshot[timeframe] = entry;
      }
    }

    fs.mkdirSync(path.dirname(MOVEMENT_SUMMARY_FLOOR_CACHE_FILE), {
      recursive: true,
    });
    fs.writeFileSync(
      MOVEMENT_SUMMARY_FLOOR_CACHE_FILE,
      JSON.stringify(snapshot, null, 2),
    );
  } catch (error) {
    console.warn("Hero movement floor cache persist failed:", error.message);
  }
}

function getLatestIsoTimestamp(first, second) {
  const firstMs = new Date(first || 0).getTime();
  const secondMs = new Date(second || 0).getTime();
  const latest = Math.max(
    Number.isFinite(firstMs) ? firstMs : 0,
    Number.isFinite(secondMs) ? secondMs : 0,
  );
  return latest ? new Date(latest).toISOString() : first || second || null;
}

function hasUsableMovementSummary(summary) {
  return Boolean(summary && Number(summary.usdValue || 0) > 0);
}

function sanitizeMovementSummaryAssets(summary) {
  if (!summary) {
    return summary;
  }

  const assets = sanitizeMovementAssets(summary.assets);
  const assetTotal = Object.values(assets).reduce(
    (sum, value) => sum + Number(value || 0),
    0,
  );

  return {
    ...summary,
    usdValue: assetTotal > 0 ? assetTotal : Number(summary.usdValue || 0),
    assets,
    aggregation: {
      ...(summary.aggregation || {}),
      assetCount: countSummaryAssets({ assets }),
      trackedAssetOnly: true,
    },
  };
}

function sanitizeMovementAssets(assets = {}) {
  const tracked = {};
  for (const [asset, value] of Object.entries(assets || {})) {
    const normalizedAsset = normalizeHeroCompositionAsset(asset);
    if (isHeroCompositionAsset(normalizedAsset)) {
      tracked[normalizedAsset] = (tracked[normalizedAsset] || 0) + Number(value || 0);
    }
  }
  return tracked;
}

function getShorterTimeframes(timeframe) {
  if (timeframe === "7d") {
    return ["24h"];
  }
  if (timeframe === "30d") {
    return ["24h", "7d"];
  }
  return [];
}

function getLongerTimeframes(timeframe) {
  if (timeframe === "24h") {
    return ["7d", "30d"];
  }
  if (timeframe === "7d") {
    return ["30d"];
  }
  return [];
}

function createPerformanceTrace(enabled, metadata = {}) {
  const startedAt = Date.now();
  const stages = [];

  return {
    enabled: Boolean(enabled),
    stage(name, ms, details = {}) {
      if (!this.enabled) {
        return;
      }

      stages.push({
        name,
        ms,
        atMs: Date.now() - startedAt,
        ...details,
      });
    },
    async time(name, fn, detailsFactory) {
      const stageStartedAt = Date.now();
      const result = await fn();
      const details = typeof detailsFactory === "function"
        ? detailsFactory(result) || {}
        : {};
      this.stage(name, Date.now() - stageStartedAt, details);
      return result;
    },
    toJSON(extra = {}) {
      return {
        ...metadata,
        ...extra,
        totalMs: Date.now() - startedAt,
        stages,
      };
    },
  };
}

function withPerformanceTrace(payload, trace, details = {}) {
  if (!trace?.enabled || !payload) {
    return payload;
  }

  return {
    ...payload,
    performance: trace.toJSON(details),
  };
}

async function getWhaleIntelligence(timeframe = "24h", options = {}) {
  const trace = createPerformanceTrace(options.includePerformance, {
    requestedTimeframe: timeframe,
  });
  const resolvedTimeframe = resolveTimeframe(timeframe);
  trace.stage("request.parse", 0, { resolvedTimeframe });

  if (!options.forceRefresh) {
    const cacheStartedAt = Date.now();
    const cached = getCachedPayload(resolvedTimeframe);
    trace.stage("cache.lookup.fresh", Date.now() - cacheStartedAt, {
      hit: Boolean(cached),
    });
    if (cached) {
      return withPerformanceTrace(cached, trace, {
        cache: "fresh",
        timeframe: resolvedTimeframe,
      });
    }
  }

  if (!options.forceRefresh) {
    const staleStartedAt = Date.now();
    const stale = getCachedPayload(resolvedTimeframe, { allowStale: true });
    trace.stage("cache.lookup.stale", Date.now() - staleStartedAt, {
      hit: Boolean(stale),
    });
    if (stale) {
      refreshTimeframeInBackground(resolvedTimeframe);
      return withPerformanceTrace(stale, trace, {
        cache: "stale",
        timeframe: resolvedTimeframe,
      });
    }
  } else {
    trace.stage("cache.bypass", 0, { forceRefresh: true });
  }

  const payload = await refreshTimeframePayload(resolvedTimeframe, {
    trace,
    forceRefresh: options.forceRefresh,
  });
  prewarmTimeframes(resolvedTimeframe);
  return withPerformanceTrace(payload, trace, {
    cache: "refreshed",
    timeframe: resolvedTimeframe,
  });
}

function countSummaryAssets(summary) {
  return Object.values(summary?.assets || {}).filter((value) => Number(value) > 0).length;
}

function refreshTimeframeInBackground(timeframe) {
  if (refreshingTimeframes.has(timeframe)) {
    return refreshingTimeframes.get(timeframe);
  }

  const refresh = refreshTimeframePayload(timeframe)
    .catch((error) => {
      console.warn(`Whale intelligence background refresh failed for ${timeframe}:`, error.message);
      return getCachedPayload(timeframe, { allowStale: true });
    })
    .finally(() => {
      refreshingTimeframes.delete(timeframe);
    });

  refreshingTimeframes.set(timeframe, refresh);
  return refresh;
}

function prewarmTimeframes(currentTimeframe) {
  for (const timeframe of Object.keys(TIMEFRAMES)) {
    if (timeframe !== currentTimeframe && !getCachedPayload(timeframe, { allowStale: true })) {
      refreshTimeframeInBackground(timeframe);
    }
  }
}

async function refreshTimeframePayload(resolvedTimeframe, options = {}) {
  const { trace, forceRefresh = false } = options;

  if (!forceRefresh && refreshingTimeframes.has(resolvedTimeframe)) {
    trace?.stage("refresh.joinInFlight", 0, { timeframe: resolvedTimeframe });
    return refreshingTimeframes.get(resolvedTimeframe);
  }

  const refresh = computeWhaleIntelligence(resolvedTimeframe, { trace })
    .finally(() => {
      refreshingTimeframes.delete(resolvedTimeframe);
    });

  if (forceRefresh) {
    return refresh;
  }

  refreshingTimeframes.set(resolvedTimeframe, refresh);
  return refresh;
}

async function computeWhaleIntelligence(resolvedTimeframe, options = {}) {
  const { trace = createPerformanceTrace(false) } = options;
  const stageDetails = (items = []) => ({
    counts: Object.fromEntries(
      items.map(([name, value]) => [
        name,
        Array.isArray(value) ? value.length : Number(value || 0),
      ]),
    ),
  });
  const warmState = Boolean(timeframeCache.get(resolvedTimeframe)?.payload);
  const config = getScanConfig(resolvedTimeframe, warmState);
  const cutoffMs = Date.now() - config.windowMs;
  const rollingCutoffMs = Date.now() - ROLLING_INTELLIGENCE_WINDOW_MS;

  const [price, covalent] = await trace.time("priceAndCovalent.parallel", () => Promise.all([
    getAvaxPriceUsd(),
    enrichWithCovalent(),
  ]));
  const highValueActivityPromise = trace.time(
    "highValueActivity.stream",
    () => getHighValueActivityStream(price.price, {
      waitForFresh: !highValueActivityCache.activity.length,
    }),
    (activity) => stageDetails([["highValueActivity", activity]]),
  );

  const discoveryBudgetMs = getDiscoveryResponseBudgetMs(resolvedTimeframe);
  const discoveryResultsPromise = Promise.allSettled([
    trace.time(
      "discovery.transactions",
      () => fetchLatestTransactions({
        pageSize: 100,
        pageLimit: config.txPages,
        cutoffMs,
      }),
      (items) => stageDetails([["transactions", items]]),
    ),
    trace.time(
      "discovery.tokenTransfers",
      () => fetchTokenAssetTransfers(config, cutoffMs, whaleThresholdUsd),
      (payload) => ({
        counts: {
          tokenTransfers: payload?.transfers?.length || 0,
          warnings: payload?.warnings?.length || 0,
        },
      }),
    ),
    trace.time(
      "discovery.focusedAvax",
      () => fetchFocusedAvaxTransfers(config, cutoffMs, whaleThresholdUsd),
      (items) => stageDetails([["focusedAvaxTransfers", items]]),
    ),
    trace.time(
      "discovery.rollingAvax",
      () => fetchRollingFocusedAvaxTransfers(rollingCutoffMs, whaleThresholdUsd),
      (items) => stageDetails([["rollingAvaxTransfers", items]]),
    ),
  ]);

  const [
    transactionResult,
    transferResult,
    focusedAvaxResult,
    rollingAvaxResult,
  ] = await trace.time(
    "discovery.parallel",
    () => withTimeout(
      discoveryResultsPromise,
      discoveryBudgetMs,
      createDiscoveryTimeoutResults(),
    ),
    (results) => ({
      timedOut: results?.[1]?.value?.warnings?.includes("discovery: response budget exceeded") || false,
      budgetMs: discoveryBudgetMs,
    }),
  );

  const transactions =
    transactionResult.status === "fulfilled" ? transactionResult.value : [];
  const tokenTransferPayload =
    transferResult.status === "fulfilled"
      ? transferResult.value
      : { transfers: [], warnings: [] };
  const tokenTransfers = tokenTransferPayload.transfers;
  const focusedAvaxTransfers =
    focusedAvaxResult.status === "fulfilled" ? focusedAvaxResult.value : [];
  const rollingAvaxTransfers =
    rollingAvaxResult.status === "fulfilled" ? rollingAvaxResult.value : [];
  const providerWarnings = [
    transactionResult.status === "rejected"
      ? `transactions: ${transactionResult.reason.message}`
      : null,
    transferResult.status === "rejected"
      ? `transfers: ${transferResult.reason.message}`
      : null,
    focusedAvaxResult.status === "rejected"
      ? `wavax-focus: ${focusedAvaxResult.reason.message}`
      : null,
    rollingAvaxResult.status === "rejected"
      ? `wavax-rolling: ${rollingAvaxResult.reason.message}`
      : null,
    ...tokenTransferPayload.warnings,
  ].filter(Boolean);

  const normalized = trace.time
    ? await trace.time("normalize.currentWindow", async () => dedupeTransfers([
    ...transactions.map((tx) => normalizeTransaction(tx, price.price)),
    ...tokenTransfers.map((transfer) => normalizeTokenTransfer(transfer, price.price)),
    ...focusedAvaxTransfers.map((transfer) => normalizeTokenTransfer(transfer, price.price)),
  ]).filter((tx) => {
    const timestampMs = new Date(tx.timestamp).getTime();
    return (
      tx.hash &&
      tx.from &&
      tx.to &&
      timestampMs >= cutoffMs &&
      tx.usdValue >= whaleThresholdUsd
    );
  }), (items) => stageDetails([["normalized", items]]))
    : dedupeTransfers([
      ...transactions.map((tx) => normalizeTransaction(tx, price.price)),
      ...tokenTransfers.map((transfer) => normalizeTokenTransfer(transfer, price.price)),
      ...focusedAvaxTransfers.map((transfer) => normalizeTokenTransfer(transfer, price.price)),
    ]).filter((tx) => {
      const timestampMs = new Date(tx.timestamp).getTime();
      return (
        tx.hash &&
        tx.from &&
        tx.to &&
        timestampMs >= cutoffMs &&
        tx.usdValue >= whaleThresholdUsd
      );
    });
  const normalizedRolling = await trace.time("normalize.rollingWindow", async () => dedupeTransfers([
    ...normalized,
    ...rollingAvaxTransfers.map((transfer) => normalizeTokenTransfer(transfer, price.price)),
  ]).filter((tx) => {
    const timestampMs = new Date(tx.timestamp).getTime();
    return (
      tx.hash &&
      tx.from &&
      tx.to &&
      timestampMs >= rollingCutoffMs &&
      tx.usdValue >= whaleThresholdUsd
    );
  }), (items) => stageDetails([["normalizedRolling", items]]));
  const [identified, identifiedRolling] = await trace.time(
    "identity.enrich.parallel",
    () => withTimeout(
      Promise.all([
        enrichTransferIdentities(normalized),
        enrichTransferIdentities(normalizedRolling),
      ]),
      IDENTITY_ENRICH_TIMEOUT_MS,
      [normalized, normalizedRolling],
    ),
    ([current, rolling]) => stageDetails([
      ["identified", current],
      ["identifiedRolling", rolling],
    ]),
  );
  const [surfaceIdentified, surfaceIdentifiedRolling] = await trace.time(
    "surface.filter",
    async () => [
      identified.filter(isSurfaceableTransfer),
      identifiedRolling.filter(isSurfaceableTransfer),
    ],
    ([current, rolling]) => stageDetails([
      ["surfaceIdentified", current],
      ["surfaceIdentifiedRolling", rolling],
    ]),
  );
  let highValueActivity = await highValueActivityPromise;
  let highValueActivityRolling = await trace.time(
    "highValueActivity.rollingBuild",
    async () => buildHighValueActivity(surfaceIdentifiedRolling),
    (activity) => stageDetails([["highValueActivityRolling", activity]]),
  );
  const topAvaxHolders = await trace.time(
    "holders.topAvax",
    () => withTimeout(
      buildTopAvaxHolders(highValueActivityRolling, price),
      topHolderCache.holders.length
        ? TOP_HOLDER_TIMEOUT_WARM_MS
        : TOP_HOLDER_TIMEOUT_COLD_MS,
      topHolderCache.holders,
    ),
    (holders) => stageDetails([["topAvaxHolders", holders]]),
  );
  if (!highValueActivity.length && highValueActivityCache.activity.length) {
    highValueActivity = highValueActivityCache.activity;
  }
  if (!highValueActivityRolling.length) {
    highValueActivityRolling = highValueActivity;
  }
  const feedIdentified = dedupeTransfers([...surfaceIdentified, ...highValueActivity]);
  const feedIdentifiedRolling = dedupeTransfers([
    ...surfaceIdentifiedRolling,
    ...highValueActivityRolling,
  ]);
  const whaleRegistry = await trace.time(
    "whaleRegistry.build",
    () => buildVerifiedWhaleRegistry(
      feedIdentifiedRolling,
      topAvaxHolders,
      price.price,
    ),
    (registry) => ({
      whales: registry?.verifiedWhales?.size || registry?.size || 0,
    }),
  );
  let [verifiedSurfaceIdentified, verifiedSurfaceIdentifiedRolling] = await trace.time(
    "feed.candidates.initial",
    async () => [
      buildLiveWhaleFeedCandidates(
        feedIdentified,
        whaleRegistry,
        { timeframe: resolvedTimeframe },
      ),
      buildLiveWhaleFeedCandidates(
        feedIdentifiedRolling,
        whaleRegistry,
      ),
    ],
    ([current, rolling]) => stageDetails([
      ["verifiedSurfaceIdentified", current],
      ["verifiedSurfaceIdentifiedRolling", rolling],
    ]),
  );
  const heroExchangeScanLimit = getHeroExchangeScanLimit(resolvedTimeframe);
  const heroExchangeNativeTransfersPromise = fetchSnowtraceHolderNativeTransfers(
    getPrioritizedExchangeScanWallets(heroExchangeScanLimit),
    cutoffMs,
    price.price,
    {
      cacheKey: `hero-exchange-native:${resolvedTimeframe}`,
      limit: heroExchangeScanLimit,
      txOffset: getHeroExchangeTxOffset(resolvedTimeframe),
      glacierPageLimit: resolvedTimeframe === "30d" ? 18 : 12,
      concurrency: 4,
    },
  );
  const [holderAssetTransfers, holderNativeTransfers, heroExchangeNativeTransfers] = await trace.time(
    "hero.enrichment.parallel",
    () => Promise.all([
      withTimeout(
      trace.time(
        "hero.holderAssetTransfers",
        () => fetchHeroHolderAssetTransfers(
          topAvaxHolders,
          cutoffMs,
          price.price,
          resolvedTimeframe,
        ),
        (items) => stageDetails([["holderAssetTransfers", items]]),
      ),
      Math.floor(HERO_HOLDER_TRANSFER_TIMEOUT_MS * 0.65),
      [],
      ),
      withTimeout(
      trace.time(
        "hero.holderNativeTransfers",
        () => fetchSnowtraceHolderNativeTransfers(
          topAvaxHolders,
          cutoffMs,
          price.price,
          { cacheKey: `hero-native:${resolvedTimeframe}`, limit: 4 },
        ),
        (items) => stageDetails([["holderNativeTransfers", items]]),
      ),
      Math.floor(HERO_HOLDER_TRANSFER_TIMEOUT_MS * 0.65),
      [],
      ),
      withTimeout(
      trace.time(
        "hero.exchangeNativeTransfers",
        () => heroExchangeNativeTransfersPromise,
        (items) => stageDetails([["heroExchangeNativeTransfers", items]]),
      ),
      HERO_HOLDER_TRANSFER_TIMEOUT_MS,
      [],
      ),
    ]),
    ([asset, native, exchangeNative]) => stageDetails([
      ["holderAssetTransfers", asset],
      ["holderNativeTransfers", native],
      ["heroExchangeNativeTransfers", exchangeNative],
    ]),
  );
  [verifiedSurfaceIdentified, verifiedSurfaceIdentifiedRolling] = await trace.time(
    "feed.candidates.final",
    async () => [
      buildLiveWhaleFeedCandidates(
        dedupeTransfers([
          ...feedIdentified,
          ...holderNativeTransfers,
          ...holderAssetTransfers,
          ...heroExchangeNativeTransfers,
        ]),
        whaleRegistry,
        { timeframe: resolvedTimeframe },
      ),
      buildLiveWhaleFeedCandidates(
        dedupeTransfers([
          ...feedIdentifiedRolling,
          ...holderNativeTransfers,
          ...holderAssetTransfers,
          ...heroExchangeNativeTransfers,
        ]),
        whaleRegistry,
      ),
    ],
    ([current, rolling]) => stageDetails([
      ["verifiedSurfaceIdentified", current],
      ["verifiedSurfaceIdentifiedRolling", rolling],
    ]),
  );
  const heroCompositionCandidates = dedupeTransfers([
    ...surfaceIdentified,
    ...highValueActivity,
    ...holderNativeTransfers,
    ...holderAssetTransfers,
    ...heroExchangeNativeTransfers,
  ]);
  const verifiedHeroCompositionTransfers = await trace.time(
    "hero.composition.qualify",
    async () => heroCompositionCandidates
      .map((tx) => attachWhaleMetadata(tx, whaleRegistry))
      .filter(isVerifiedWhaleTransfer),
    (items) => stageDetails([["verifiedHeroCompositionTransfers", items]]),
  );
  const whales = await trace.time("feed.classify.current", async () => verifiedSurfaceIdentified
    .map((tx) => ({
      ...tx,
      type: classifyWhaleTransfer(tx, verifiedSurfaceIdentified),
      label: buildLabel(tx, verifiedSurfaceIdentified),
      fromLabel: getTransferLabel(tx.from, tx.fromEntity, verifiedSurfaceIdentified).label,
      toLabel: getTransferLabel(tx.to, tx.toEntity, verifiedSurfaceIdentified).label,
    }))
    .map((tx, _index, allTransfers) => ({
      ...tx,
      score: scoreTransfer(tx, allTransfers),
    }))
    .sort(compareFeedEvents), (items) => stageDetails([["whales", items]]));
  const rollingWhales = await trace.time("feed.classify.rolling", async () => verifiedSurfaceIdentifiedRolling
    .map((tx) => ({
      ...tx,
      type: classifyWhaleTransfer(tx, verifiedSurfaceIdentifiedRolling),
      label: buildLabel(tx, verifiedSurfaceIdentifiedRolling),
      fromLabel: getTransferLabel(tx.from, tx.fromEntity, verifiedSurfaceIdentifiedRolling).label,
      toLabel: getTransferLabel(tx.to, tx.toEntity, verifiedSurfaceIdentifiedRolling).label,
    }))
    .map((tx, _index, allTransfers) => ({
      ...tx,
      score: scoreTransfer(tx, allTransfers),
    }))
    .sort((a, b) => b.score - a.score || new Date(b.timestamp) - new Date(a.timestamp)), (items) => stageDetails([["rollingWhales", items]]));
  const intelligenceWhales = rollingWhales.length ? rollingWhales : whales;
  const spotlights = await trace.time(
    "spotlights.build",
    () => buildSpotlights(intelligenceWhales, resolvedTimeframe, cutoffMs),
    (items) => stageDetails([["spotlights", items]]),
  );
  const displayWhales = whales;
  const nativeAvaxWhales = await trace.time(
    "nativeWhales.build",
    () => withTimeout(
      buildNativeAvaxWhales(
        highValueActivityRolling,
        price,
        topAvaxHolders,
      ),
      nativeWhaleCache.holders.length
        ? NATIVE_WHALE_TIMEOUT_WARM_MS
        : NATIVE_WHALE_TIMEOUT_COLD_MS,
      nativeWhaleCache.holders,
    ),
    (items) => stageDetails([["nativeAvaxWhales", items]]),
  );
  const activityForSummary = displayWhales.length ? displayWhales : highValueActivity;
  const accumulationSummary = await trace.time(
    "summary.accumulation",
    async () => buildAccumulationSummary(whales, resolvedTimeframe, cutoffMs),
  );
  const heroSummaryTransfers = dedupeTransfers([
    ...verifiedHeroCompositionTransfers,
    ...displayWhales,
  ]);
  const heroMovementSummary = await trace.time(
    "summary.hero",
    async () => buildHeroMovementSummary(
      heroSummaryTransfers,
      resolvedTimeframe,
      cutoffMs,
      price,
    ),
    (summary) => ({
      usdValue: summary?.usdValue || 0,
      assetCount: countSummaryAssets(summary),
    }),
  );
  const movementSummary = heroMovementSummary.usdValue > 0
    ? heroMovementSummary
    : buildMovementSummary(activityForSummary, resolvedTimeframe, cutoffMs, price);

  const payload = await trace.time("payload.assemble", async () => ({
    success: true,
    updatedAt: new Date().toISOString(),
    timeframe: resolvedTimeframe,
    timeframeLabel: config.label,
    thresholdUsd: whaleThresholdUsd,
    targetFeedEntries: MIN_FEED_ENTRIES,
    price,
    covalent,
    providerWarnings,
    accumulationSummary,
    movementSummary,
    whales: displayWhales,
    highValueActivity,
    chart: buildChart(activityForSummary, config),
    spotlights,
    topAvaxHolders,
    nativeAvaxWhales,
    marketPulse: buildPulse(activityForSummary, price, resolvedTimeframe),
  }));

  return trace.time(
    "cache.setPayload",
    async () => setCachedPayload(resolvedTimeframe, payload),
  );
}

function getScanConfig(timeframe, warmState = false) {
  const baseConfig = TIMEFRAMES[timeframe];
  if (!warmState) {
    return baseConfig;
  }

  return {
    ...baseConfig,
    txPages: Math.max(4, Math.ceil(baseConfig.txPages * 0.35)),
    transferPages: Math.max(2, Math.ceil(baseConfig.transferPages * 0.5)),
    minTokenPages: 1,
    targetCandidates: Math.max(MIN_FEED_ENTRIES, Math.ceil(baseConfig.targetCandidates * 0.45)),
    assetLimit: Math.min(baseConfig.assetLimit, 4),
    spotlightWavaxPages: Math.max(4, Math.ceil(baseConfig.spotlightWavaxPages * 0.4)),
  };
}

module.exports = {
  getWhaleIntelligence,
  getHighValueActivityIntelligence,
  resolveTimeframe,
};
