const {
  chainId,
  glacierApiKey,
  glacierBaseUrl,
  wavaxAddress,
} = require("../config/env");

const balanceCache = new Map();
const codeCache = new Map();
const requestCache = new Map();
const BALANCE_CACHE_MS = 60000;
const CODE_CACHE_MS = 10 * 60 * 1000;
const REQUEST_CACHE_MS = 30 * 1000;
const PROVIDER_TIMEOUT_MS = 6500;
const AVALANCHE_RPC_URL = "https://api.avax.network/ext/bc/C/rpc";

function buildHeaders() {
  const headers = {};
  if (glacierApiKey) {
    headers["x-glacier-api-key"] = glacierApiKey;
  }

  return headers;
}

function pruneRequestCache() {
  if (requestCache.size < 500) {
    return;
  }

  const now = Date.now();
  for (const [key, cached] of requestCache.entries()) {
    if (now > cached.expiresAt) {
      requestCache.delete(key);
    }
  }
}

function getTimestampMs(item) {
  return (
    item.blockTimestampMilliseconds ||
    Number(item.blockTimestamp) * 1000 ||
    Date.now()
  );
}

async function fetchJsonWithRetry(url, headers, retries = 2) {
  pruneRequestCache();
  const cacheKey = url.toString();
  const cached = requestCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.value;
  }

  let lastError;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers,
        signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
      });
      if (response.status === 429) {
        return { rateLimited: true, payload: null };
      }

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const value = { rateLimited: false, payload: await response.json() };
      requestCache.set(cacheKey, {
        value,
        expiresAt: Date.now() + REQUEST_CACHE_MS,
      });
      return value;
    } catch (error) {
      lastError = error;
      if (attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, 450 * (attempt + 1)));
      }
    }
  }

  throw lastError;
}

async function fetchLatestTransactions({
  pageSize = 100,
  pageLimit = 10,
  cutoffMs,
  includeMetadata = false,
  maxElapsedMs = 0,
} = {}) {
  const headers = buildHeaders();
  const transactions = [];
  let pageToken = "";
  let pagesFetched = 0;
  let oldestTimestampReached = Number.POSITIVE_INFINITY;
  let reachedCutoff = false;
  let exhausted = false;
  let rateLimited = false;
  let hitTimeBudget = false;
  const startedAt = Date.now();

  for (let page = 0; page < pageLimit; page += 1) {
    const url = new URL(`${glacierBaseUrl}/chains/${chainId}/transactions`);
    url.searchParams.set("pageSize", String(pageSize));
    url.searchParams.set("status", "success");
    if (pageToken) {
      url.searchParams.set("pageToken", pageToken);
    }

    const result = await fetchJsonWithRetry(url, headers);
    if (result.rateLimited) {
      rateLimited = true;
      break;
    }

    const payload = result.payload;
    const pageTransactions = Array.isArray(payload.transactions)
      ? payload.transactions
      : [];
    transactions.push(...pageTransactions);
    pagesFetched = page + 1;

    const oldestTimestamp = pageTransactions.reduce(
      (oldest, item) => Math.min(oldest, getTimestampMs(item)),
      Number.POSITIVE_INFINITY,
    );
    if (Number.isFinite(oldestTimestamp)) {
      oldestTimestampReached = Math.min(oldestTimestampReached, oldestTimestamp);
    }

    pageToken = payload.nextPageToken;
    reachedCutoff = Boolean(cutoffMs && oldestTimestamp < cutoffMs);
    exhausted = !pageToken || pageTransactions.length < pageSize;
    if (exhausted || reachedCutoff) {
      break;
    }

    hitTimeBudget = Boolean(maxElapsedMs && Date.now() - startedAt >= maxElapsedMs);
    if (hitTimeBudget) {
      break;
    }
  }

  if (includeMetadata) {
    return {
      transactions,
      metadata: buildDiscoveryMetadata({
        transferCount: transactions.length,
        pagesFetched,
        pageSize,
        pageLimit,
        oldestTimestampReached,
        cutoffMs,
        reachedCutoff,
        exhausted,
        rateLimited,
        hitTimeBudget,
        stoppedByCandidateTarget: false,
        hasNextPage: Boolean(pageToken),
      }),
    };
  }

  return transactions;
}

async function fetchAddressTransactions({
  address,
  pageSize = 100,
  pageLimit = 4,
  cutoffMs,
} = {}) {
  if (!address) {
    return [];
  }

  const headers = buildHeaders();
  const transactions = [];
  let pageToken = "";

  for (let page = 0; page < pageLimit; page += 1) {
    const url = new URL(
      `${glacierBaseUrl}/chains/${chainId}/addresses/${address}/transactions`,
    );
    url.searchParams.set("pageSize", String(pageSize));
    url.searchParams.set("status", "success");
    if (pageToken) {
      url.searchParams.set("pageToken", pageToken);
    }

    const result = await fetchJsonWithRetry(url, headers, 1);
    if (result.rateLimited) {
      return transactions;
    }

    const payload = result.payload;
    const pageTransactions = Array.isArray(payload.transactions)
      ? payload.transactions
      : [];
    transactions.push(...pageTransactions);

    const oldestTimestamp = pageTransactions.reduce(
      (oldest, item) => Math.min(oldest, getTimestampMs(item)),
      Number.POSITIVE_INFINITY,
    );

    pageToken = payload.nextPageToken;
    if (
      !pageToken ||
      pageTransactions.length < pageSize ||
      (cutoffMs && oldestTimestamp < cutoffMs)
    ) {
      break;
    }
  }

  return transactions;
}

async function fetchWavaxTransfers({ pageSize = 100, pageLimit = 8, cutoffMs } = {}) {
  return fetchTokenTransfers({ tokenAddress: wavaxAddress, pageSize, pageLimit, cutoffMs });
}

function getTransferUsdValue(transfer) {
  const decimals = transfer.erc20Token?.decimals || 18;
  const amount = Number(transfer.value || 0) / 10 ** decimals;
  const price = Number(transfer.erc20Token?.price?.value);

  if (!Number.isFinite(amount) || !Number.isFinite(price) || price <= 0) {
    return 0;
  }

  return amount * price;
}

async function fetchTokenTransfers({
  tokenAddress,
  pageSize = 100,
  pageLimit = 8,
  cutoffMs,
  candidateThresholdUsd = 0,
  targetCandidates = 0,
  minPages = 2,
  includeMetadata = false,
  maxElapsedMs = 0,
} = {}) {
  const headers = buildHeaders();
  const transfers = [];
  let pageToken = "";
  let candidateCount = 0;
  let pagesFetched = 0;
  let oldestTimestampReached = Number.POSITIVE_INFINITY;
  let reachedCutoff = false;
  let exhausted = false;
  let rateLimited = false;
  let stoppedByCandidateTarget = false;
  let hitTimeBudget = false;
  const startedAt = Date.now();

  for (let page = 0; page < pageLimit; page += 1) {
    const url = new URL(
      `${glacierBaseUrl}/chains/${chainId}/tokens/${tokenAddress}/transfers`,
    );
    url.searchParams.set("pageSize", String(pageSize));
    if (pageToken) {
      url.searchParams.set("pageToken", pageToken);
    }

    const result = await fetchJsonWithRetry(url, headers);
    if (result.rateLimited) {
      rateLimited = true;
      break;
    }

    const payload = result.payload;
    const pageTransfers = Array.isArray(payload.transfers) ? payload.transfers : [];
    transfers.push(...pageTransfers);
    pagesFetched = page + 1;
    candidateCount += pageTransfers.filter(
      (transfer) => getTransferUsdValue(transfer) >= candidateThresholdUsd,
    ).length;
    const oldestTimestamp = pageTransfers.reduce(
      (oldest, item) => Math.min(oldest, getTimestampMs(item)),
      Number.POSITIVE_INFINITY,
    );
    if (Number.isFinite(oldestTimestamp)) {
      oldestTimestampReached = Math.min(oldestTimestampReached, oldestTimestamp);
    }

    pageToken = payload.nextPageToken;
    reachedCutoff = Boolean(cutoffMs && oldestTimestamp < cutoffMs);
    exhausted = !pageToken || pageTransfers.length < pageSize;
    stoppedByCandidateTarget =
      targetCandidates > 0 && page + 1 >= minPages && candidateCount >= targetCandidates;
    if (exhausted || reachedCutoff || stoppedByCandidateTarget) {
      break;
    }

    hitTimeBudget = Boolean(maxElapsedMs && Date.now() - startedAt >= maxElapsedMs);
    if (hitTimeBudget) {
      break;
    }
  }

  if (includeMetadata) {
    return {
      transfers,
      metadata: buildDiscoveryMetadata({
        transferCount: transfers.length,
        pagesFetched,
        pageSize,
        pageLimit,
        oldestTimestampReached,
        cutoffMs,
        reachedCutoff,
        exhausted,
        rateLimited,
        hitTimeBudget,
        stoppedByCandidateTarget,
        candidateCount,
        targetCandidates,
        hasNextPage: Boolean(pageToken),
      }),
    };
  }

  return transfers;
}

function buildDiscoveryMetadata({
  transferCount,
  pagesFetched,
  pageSize,
  pageLimit,
  oldestTimestampReached,
  cutoffMs,
  reachedCutoff,
  exhausted,
  rateLimited,
  hitTimeBudget,
  stoppedByCandidateTarget,
  candidateCount = 0,
  targetCandidates = 0,
  hasNextPage = false,
}) {
  const oldestTimestampMs = Number.isFinite(oldestTimestampReached)
    ? oldestTimestampReached
    : null;
  const hitSafetyLimit =
    hasNextPage &&
    pagesFetched >= pageLimit &&
    !reachedCutoff &&
    !exhausted &&
    !rateLimited &&
    !stoppedByCandidateTarget;
  const hasCutoff = Number.isFinite(cutoffMs);
  const complete = hasCutoff ? Boolean(reachedCutoff) : Boolean(exhausted);
  const incompleteReason = complete
    ? null
    : rateLimited
      ? "rate_limited"
      : hitTimeBudget
        ? "time_budget"
        : stoppedByCandidateTarget
          ? "candidate_target"
          : hitSafetyLimit
            ? "safety_limit"
            : exhausted && hasCutoff
              ? "exhausted_before_cutoff"
              : "unknown";

  return {
    transferCount,
    pagesFetched,
    pageSize,
    pageLimit,
    oldestTimestampMs,
    oldestTimestamp: oldestTimestampMs ? new Date(oldestTimestampMs).toISOString() : null,
    cutoffMs: Number.isFinite(cutoffMs) ? cutoffMs : null,
    cutoff: Number.isFinite(cutoffMs) ? new Date(cutoffMs).toISOString() : null,
    reachedCutoff: Boolean(reachedCutoff),
    exhausted: Boolean(exhausted),
    rateLimited: Boolean(rateLimited),
    hitTimeBudget: Boolean(hitTimeBudget),
    stoppedByCandidateTarget: Boolean(stoppedByCandidateTarget),
    hitSafetyLimit,
    complete,
    incompleteReason,
    candidateCount,
    targetCandidates,
  };
}

function parseBalanceAmount(balance) {
  const decimals = Number(balance?.decimals || 18);
  const rawBalance = Number(balance?.balance || 0);

  if (!Number.isFinite(rawBalance)) {
    return 0;
  }

  return rawBalance / 10 ** decimals;
}

function parseBalanceUsdValue(balance, amount) {
  const value = Number(balance?.balanceValue?.value);
  if (Number.isFinite(value) && value >= 0) {
    return value;
  }

  const price = Number(balance?.price?.value);
  return Number.isFinite(price) && price > 0 ? amount * price : 0;
}

function getCachedBalance(address) {
  const cached = balanceCache.get(address.toLowerCase());
  if (!cached || Date.now() > cached.expiresAt) {
    return null;
  }

  return cached.value;
}

function setCachedBalance(address, value) {
  balanceCache.set(address.toLowerCase(), {
    value,
    expiresAt: Date.now() + BALANCE_CACHE_MS,
  });

  return value;
}

function getCachedCode(address) {
  const cached = codeCache.get(address.toLowerCase());
  if (!cached || Date.now() > cached.expiresAt) {
    return null;
  }

  return cached.value;
}

function setCachedCode(address, value) {
  codeCache.set(address.toLowerCase(), {
    value,
    expiresAt: Date.now() + CODE_CACHE_MS,
  });

  return value;
}

async function fetchAddressCode(address) {
  if (!address) {
    return "0x";
  }

  const cached = getCachedCode(address);
  if (cached !== null) {
    return cached;
  }

  const response = await fetch(AVALANCHE_RPC_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "eth_getCode",
      params: [address, "latest"],
    }),
  });

  if (!response.ok) {
    throw new Error(`RPC HTTP ${response.status}`);
  }

  const payload = await response.json();
  return setCachedCode(address, payload.result || "0x");
}

async function isContractAddress(address) {
  const code = await fetchAddressCode(address);
  return Boolean(code && code !== "0x");
}

async function fetchWalletAvaxBalance(address) {
  if (!address) {
    return null;
  }

  const cached = getCachedBalance(address);
  if (cached) {
    return cached;
  }

  const headers = buildHeaders();
  const nativeUrl = new URL(
    `${glacierBaseUrl}/chains/${chainId}/addresses/${address}/balances:getNative`,
  );
  nativeUrl.searchParams.set("currency", "usd");

  const erc20Url = new URL(
    `${glacierBaseUrl}/chains/${chainId}/addresses/${address}/balances:listErc20`,
  );
  erc20Url.searchParams.set("pageSize", "10");
  erc20Url.searchParams.set("currency", "usd");
  erc20Url.searchParams.set("contractAddresses", wavaxAddress);

  const [nativeResult, erc20Result] = await Promise.allSettled([
    fetchJsonWithRetry(nativeUrl, headers, 1),
    fetchJsonWithRetry(erc20Url, headers, 1),
  ]);

  const nativeBalance =
    nativeResult.status === "fulfilled" && !nativeResult.value.rateLimited
      ? nativeResult.value.payload?.nativeTokenBalance
      : null;
  const wavaxBalance =
    erc20Result.status === "fulfilled" && !erc20Result.value.rateLimited
      ? erc20Result.value.payload?.erc20TokenBalances?.find(
          (balance) => balance.symbol === "WAVAX",
        )
      : null;

  if (
    (nativeResult.status === "fulfilled" && nativeResult.value.rateLimited) ||
    (erc20Result.status === "fulfilled" && erc20Result.value.rateLimited)
  ) {
    return null;
  }

  const nativeAmount = parseBalanceAmount(nativeBalance);
  const nativeUsdValue = parseBalanceUsdValue(nativeBalance, nativeAmount);
  const wavaxAmount = parseBalanceAmount(wavaxBalance);
  const wavaxUsdValue = parseBalanceUsdValue(wavaxBalance, wavaxAmount);

  return setCachedBalance(address, {
    asset: "AVAX/WAVAX",
    amount: nativeAmount + wavaxAmount,
    usdValue: nativeUsdValue + wavaxUsdValue,
    nativeAmount,
    nativeUsdValue,
    wavaxAmount,
    wavaxUsdValue,
    source: "glacier-balances",
  });
}

module.exports = {
  fetchLatestTransactions,
  fetchAddressTransactions,
  fetchWavaxTransfers,
  fetchTokenTransfers,
  fetchWalletAvaxBalance,
  fetchAddressCode,
  isContractAddress,
};
