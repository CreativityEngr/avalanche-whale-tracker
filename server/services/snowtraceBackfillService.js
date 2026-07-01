const {
  chainId,
  snowtraceApiKey,
  snowtraceApiUrl,
} = require("../config/env");
const { labeledWallets } = require("../config/walletLabels");
const {
  buildLedgerEventsFromNativeAvaxTransfers,
  getLedgerCoverageReport,
  getLedgerNativeAvaxTargetCandidates,
  recordSyncState,
  writeLedgerEventContextSnapshots,
  writeLedgerEvents,
} = require("./ledgerService");
const { getAvaxPriceUsd } = require("./priceService");

const ROUTESCAN_SNOWTRACE_API =
  process.env.SNOWTRACE_ROUTESCAN_API_URL ||
  "https://api.routescan.io/v2/network/mainnet/evm/43114/etherscan/api";
const BACKFILL_PROVIDER = "snowtrace";
const BACKFILL_FLOW = "snowtrace-token-backfill";
const NATIVE_AVAX_FLOW = "snowtrace-native-avax-backfill";
const DEFAULT_CHUNK_BLOCKS = getPositiveIntegerEnv("SNOWTRACE_BACKFILL_CHUNK_BLOCKS", 1200);
const DEFAULT_OFFSET = getPositiveIntegerEnv("SNOWTRACE_BACKFILL_PAGE_SIZE", 1000);
const DEFAULT_RATE_LIMIT_MS = getPositiveIntegerEnv("SNOWTRACE_BACKFILL_RATE_LIMIT_MS", 550);
const DEFAULT_MAX_CHUNKS = getPositiveIntegerEnv("SNOWTRACE_BACKFILL_MAX_CHUNKS", 4);
const DEFAULT_MAX_PAGES_PER_CHUNK = getPositiveIntegerEnv(
  "SNOWTRACE_BACKFILL_MAX_PAGES_PER_CHUNK",
  6,
);
const DEFAULT_NATIVE_MAX_TARGETS = getPositiveIntegerEnv("SNOWTRACE_NATIVE_MAX_TARGETS", 30);
const DEFAULT_NATIVE_DYNAMIC_TARGETS = getPositiveIntegerEnv("SNOWTRACE_NATIVE_DYNAMIC_TARGETS", 150);
const DEFAULT_COVERAGE_ASSETS_PER_ITERATION = getPositiveIntegerEnv(
  "SNOWTRACE_COVERAGE_ASSETS_PER_ITERATION",
  2,
);
const DEFAULT_NATIVE_MAX_PAGES_PER_TARGET = getPositiveIntegerEnv(
  "SNOWTRACE_NATIVE_MAX_PAGES_PER_TARGET",
  4,
);
const ROUTESCAN_MAX_RESULT_WINDOW = 10000;
const ONE_DAY_SECONDS = 24 * 60 * 60;
const RETENTION_WINDOWS = {
  "24h": { key: "24h", label: "24H", hours: 24 },
  "7d": { key: "7d", label: "7D", hours: 7 * 24 },
  "30d": { key: "30d", label: "30D", hours: 30 * 24 },
};
const TOKEN_ASSETS = {
  USDC: {
    symbol: "USDC",
    address: "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E",
    decimals: 6,
  },
  "USDC.e": {
    symbol: "USDC.e",
    address: "0xA7D7079b0FEaD91F3e65f86E8915Cb59c1a4C664",
    decimals: 6,
  },
  USDT: {
    symbol: "USDT",
    address: "0x9702230A8Ea53601f5cD2dc00fDBc13d4DF4A8c7",
    decimals: 6,
  },
  WAVAX: {
    symbol: "WAVAX",
    address: "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7",
    decimals: 18,
  },
};
const LOCAL_IDENTITY_BY_ADDRESS = buildLocalIdentityIndex();

function getBackfillTargets() {
  return Object.values(TOKEN_ASSETS).map((asset) => ({ ...asset }));
}

function getNativeAvaxBackfillTargets(options = {}) {
  const windowKey = normalizeBackfillWindow(options.windowKey || options.window || options.timeframe || "30d");
  const hours = getPositiveInteger(options.hours, RETENTION_WINDOWS[windowKey].hours);
  const explicitTargets = normalizeNativeAvaxTargets(
    options.targets || options.addresses || options.targetAddresses,
  );
  const includeDynamicTargets =
    options.dynamicTargets !== false && options.useDynamicTargets !== false;
  const dynamicLimit = getPositiveInteger(
    options.dynamicTargetLimit || options.maxDynamicTargets,
    DEFAULT_NATIVE_DYNAMIC_TARGETS,
  );
  const dynamicTargets = includeDynamicTargets
    ? getLedgerNativeAvaxTargetCandidates({
        hours,
        limit: dynamicLimit,
        minUsdValue: options.nativeTargetMinUsd || options.minNativeTargetUsd,
      })
    : [];

  return rankNativeAvaxTargets(normalizeNativeAvaxTargets([...explicitTargets, ...dynamicTargets]));
}

async function runSnowtrace24hBackfill(options = {}) {
  return runSnowtraceBackfillWindow({
    ...options,
    windowKey: "24h",
    hours: Math.min(24, Math.max(1, Number(options.hours || 24))),
  });
}

async function runSnowtraceHistoricalBackfill(options = {}) {
  const windowKey = normalizeBackfillWindow(options.window || options.timeframe || "30d");
  return runSnowtraceBackfillWindow({
    ...options,
    windowKey,
    hours: RETENTION_WINDOWS[windowKey].hours,
  });
}

async function runSnowtraceCoverageSync(options = {}) {
  const startedAt = Date.now();
  const assetSymbols = normalizeRequestedAssetSymbols(options.assets);
  const requestedTokenAssets = assetSymbols
    .map((assetSymbol) => TOKEN_ASSETS[assetSymbol])
    .filter(Boolean);
  const includeNativeAvax = assetSymbols.includes("AVAX");
  const windowKey = normalizeBackfillWindow(options.window || options.timeframe || "30d");
  const maxIterations = getPositiveInteger(options.maxIterations, 1);
  const maxRuntimeMs = getPositiveInteger(
    options.maxRuntimeMs,
    getPositiveInteger(options.maxMinutes, 8) * 60 * 1000,
  );
  const minCompletionPercent = getPositiveNumber(options.minCompletionPercent, 99.5);
  const freshnessGraceMs = getPositiveInteger(options.freshnessGraceMs, 20 * 60 * 1000);
  const iterations = [];

  let coverage = getLedgerCoverageReport({ freshnessGraceMs });
  let complete = isCoverageHealthy(coverage, assetSymbols, minCompletionPercent);

  for (let iteration = 1; iteration <= maxIterations && !complete; iteration += 1) {
    if (Date.now() - startedAt >= maxRuntimeMs) {
      break;
    }

    const before = summarizeCoverageReport(coverage, assetSymbols);
    const syncRuns = [];

    const assetsForIteration = orderAssetsForCoverageSync(assetSymbols, coverage, windowKey).slice(
      0,
      getPositiveInteger(options.maxAssetsPerIteration, DEFAULT_COVERAGE_ASSETS_PER_ITERATION),
    );

    for (const assetSymbol of assetsForIteration) {
      if (Date.now() - startedAt >= maxRuntimeMs) {
        break;
      }

      if (assetSymbol === "AVAX" && includeNativeAvax) {
        const nativeSync = await runSnowtraceNativeAvaxBackfill({
          ...options,
          window: windowKey,
        });
        syncRuns.push(summarizeBackfillResult(nativeSync));
        continue;
      }

      if (TOKEN_ASSETS[assetSymbol]) {
        const tokenSync = await runSnowtraceHistoricalBackfill({
          ...options,
          assets: [assetSymbol],
          window: windowKey,
        });
        syncRuns.push(summarizeBackfillResult(tokenSync));
      }
    }

    const sync = {
      success: syncRuns.every((run) => run.success !== false),
      runs: syncRuns,
    };
    coverage = getLedgerCoverageReport({ freshnessGraceMs });
    complete = isCoverageHealthy(coverage, assetSymbols, minCompletionPercent);

    iterations.push({
      iteration,
      before,
      sync,
      after: summarizeCoverageReport(coverage, assetSymbols),
      complete,
    });
  }

  return {
    success: iterations.every((iteration) => iteration.sync.success !== false),
    complete,
    provider: BACKFILL_PROVIDER,
    syncWindow: windowKey,
    assets: assetSymbols,
    minCompletionPercent,
    iterations,
    coverage: summarizeCoverageReport(coverage, assetSymbols),
    durationMs: Date.now() - startedAt,
    stoppedReason: complete
      ? "coverage_healthy"
      : iterations.length >= maxIterations
        ? "iteration_limit"
        : "runtime_limit",
  };
}

async function runSnowtraceBackfillWindow(options = {}) {
  const startedAt = Date.now();
  const requestedAssets = normalizeRequestedAssets(options.assets);
  const windowKey = normalizeBackfillWindow(options.windowKey || options.window || "24h");
  const hours = getPositiveInteger(options.hours, RETENTION_WINDOWS[windowKey].hours);
  const cutoffTimestampSeconds = Math.floor(Date.now() / 1000) - hours * 60 * 60;
  const chunkBlocks = getPositiveInteger(options.chunkBlocks, DEFAULT_CHUNK_BLOCKS);
  const maxChunks = getPositiveInteger(options.maxChunks, DEFAULT_MAX_CHUNKS);
  const offset = getPositiveInteger(options.offset, DEFAULT_OFFSET);
  const maxPagesPerChunk = getPositiveInteger(
    options.maxPagesPerChunk,
    DEFAULT_MAX_PAGES_PER_CHUNK,
  );
  const rateLimitMs = getPositiveInteger(options.rateLimitMs, DEFAULT_RATE_LIMIT_MS);
  const latestBlock = await getCurrentBlockNumber();
  const cutoffBlock = await getBlockByTimestamp(cutoffTimestampSeconds, "after");
  const avaxPriceUsd = await resolveAvaxPriceForAssets(requestedAssets);
  const summaries = [];

  for (const asset of requestedAssets) {
    summaries.push(
      await backfillAsset24h({
        asset,
        windowKey,
        targetHours: hours,
        cutoffBlock,
        latestBlock,
        cutoffTimestampSeconds,
        chunkBlocks,
        maxChunks,
        offset,
        maxPagesPerChunk,
        rateLimitMs,
        avaxPriceUsd,
      }),
    );
  }

  return {
    success: summaries.every((summary) => summary.success),
    provider: BACKFILL_PROVIDER,
    timeframe: windowKey,
    targetHours: hours,
    cutoffBlock,
    latestBlock,
    cutoffTimestamp: new Date(cutoffTimestampSeconds * 1000).toISOString(),
    assets: summaries,
    durationMs: Date.now() - startedAt,
    updatedAt: new Date().toISOString(),
  };
}

async function runSnowtraceNativeAvaxBackfill(options = {}) {
  const startedAt = Date.now();
  const windowKey = normalizeBackfillWindow(options.windowKey || options.window || "30d");
  const hours = getPositiveInteger(options.hours, RETENTION_WINDOWS[windowKey].hours);
  const cutoffTimestampSeconds = Math.floor(Date.now() / 1000) - hours * 60 * 60;
  const chunkBlocks = getPositiveInteger(options.chunkBlocks, DEFAULT_CHUNK_BLOCKS);
  const maxChunks = getPositiveInteger(options.maxChunks, DEFAULT_MAX_CHUNKS);
  const offset = getPositiveInteger(options.offset, DEFAULT_OFFSET);
  const maxPagesPerTarget = getPositiveInteger(
    options.maxPagesPerTarget || options.maxPagesPerChunk,
    DEFAULT_NATIVE_MAX_PAGES_PER_TARGET,
  );
  const maxTargets = getPositiveInteger(options.maxTargets, DEFAULT_NATIVE_MAX_TARGETS);
  const rateLimitMs = getPositiveInteger(options.rateLimitMs, DEFAULT_RATE_LIMIT_MS);
  const latestBlock = await getCurrentBlockNumber();
  const cutoffBlock = await getBlockByTimestamp(cutoffTimestampSeconds, "after");
  const avaxPriceUsd = await resolveNativeAvaxPrice();
  const targets = getNativeAvaxBackfillTargets({
    ...options,
    window: windowKey,
    hours,
  }).slice(0, maxTargets);
  const summaries = [];

  for (const target of targets) {
    summaries.push(
      await backfillNativeAvaxTarget({
        target,
        windowKey,
        targetHours: hours,
        cutoffBlock,
        latestBlock,
        cutoffTimestampSeconds,
        chunkBlocks,
        maxChunks,
        offset,
        maxPagesPerTarget,
        rateLimitMs,
        avaxPriceUsd,
      }),
    );

    if (rateLimitMs > 0) {
      await delay(rateLimitMs);
    }
  }

  const aggregate = summarizeNativeTargetCoverage({
    summaries,
    latestBlock,
    cutoffBlock,
    windowKey,
    targetHours: hours,
    cutoffTimestampSeconds,
    chunkBlocks,
    maxTargets,
  });

  recordSyncState(getSyncKey("AVAX", windowKey), {
    provider: BACKFILL_PROVIDER,
    assetSymbol: "AVAX",
    tokenAddress: null,
    cursor: JSON.stringify({
      windowKey,
      latestBlock,
      cutoffBlock,
      targetCount: targets.length,
      completedTargets: aggregate.completedTargets,
      updatedAt: new Date().toISOString(),
    }),
    lastCompleteBlock: aggregate.lastCompleteBlock,
    oldestTimestampMs: aggregate.oldestTimestampMs,
    newestTimestampMs: aggregate.newestTimestampMs,
    completenessStatus: aggregate.completionStatus,
    lastError: aggregate.lastError,
    metadata: {
      timeframe: windowKey,
      targetHours: hours,
      incompleteReason: aggregate.incompleteReason,
      targetCount: targets.length,
      completedTargets: aggregate.completedTargets,
      targetCompletionPercent: aggregate.targetCompletionPercent,
      eventsDiscovered: aggregate.eventsDiscovered,
      eventsWritten: aggregate.eventsWritten,
      deduped: aggregate.deduped,
      blocksProcessed: aggregate.blocksProcessed,
      blocksCompleted: aggregate.blocksCompleted,
      pagesFetched: aggregate.pagesFetched,
      chunkBlocks,
      cutoffBlock,
      latestBlock,
    },
  });

  return {
    success: summaries.every((summary) => summary.success),
    provider: BACKFILL_PROVIDER,
    sourceFlow: NATIVE_AVAX_FLOW,
    timeframe: windowKey,
    targetHours: hours,
    cutoffBlock,
    latestBlock,
    cutoffTimestamp: new Date(cutoffTimestampSeconds * 1000).toISOString(),
    targetCount: targets.length,
    targets: summaries,
    assets: [
      {
        asset: "AVAX",
        success: summaries.every((summary) => summary.success),
        completionStatus: aggregate.completionStatus,
        incompleteReason: aggregate.incompleteReason,
        blocksProcessed: aggregate.blocksProcessed,
        blocksCompleted: aggregate.blocksCompleted,
        eventsDiscovered: aggregate.eventsDiscovered,
        eventsWritten: aggregate.eventsWritten,
        deduped: aggregate.deduped,
        oldestTimestamp: aggregate.oldestTimestampMs
          ? new Date(aggregate.oldestTimestampMs).toISOString()
          : null,
        newestTimestamp: aggregate.newestTimestampMs
          ? new Date(aggregate.newestTimestampMs).toISOString()
          : null,
        estimatedCompletionPercent: aggregate.targetCompletionPercent,
        durationMs: Date.now() - startedAt,
        error: aggregate.lastError,
      },
    ],
    durationMs: Date.now() - startedAt,
    updatedAt: new Date().toISOString(),
  };
}

async function backfillNativeAvaxTarget({
  target,
  windowKey = "24h",
  targetHours = 24,
  cutoffBlock,
  latestBlock,
  cutoffTimestampSeconds,
  chunkBlocks,
  maxChunks,
  offset,
  maxPagesPerTarget,
  rateLimitMs,
  avaxPriceUsd,
}) {
  const startedAt = Date.now();
  const syncKey = getNativeSyncKey(target.address, windowKey);
  const previousState = getBackfillState(syncKey);
  let activeChunk =
    normalizeActiveChunk(previousState.cursor) ||
    recoverLegacyPageLimitedChunk(previousState.cursor, previousState.row);
  let nextEndBlock = Number(previousState.cursor?.nextEndBlock || latestBlock);
  let completedThroughBlock = Number(previousState.cursor?.completedThroughBlock || latestBlock + 1);
  let blocksProcessed = 0;
  let blocksCompleted = 0;
  let eventsDiscovered = 0;
  let eventsWritten = 0;
  let deduped = 0;
  let oldestTimestampMs = null;
  let newestTimestampMs = null;
  let chunksProcessed = 0;
  let pagesFetched = 0;
  let completionStatus = "incomplete";
  let incompleteReason = "chunk_limit";
  let lastError = null;

  const staleWindowCheckpoint =
    nextEndBlock < cutoffBlock || (activeChunk && activeChunk.endBlock < cutoffBlock);

  if (staleWindowCheckpoint) {
    nextEndBlock = latestBlock;
    completedThroughBlock = latestBlock + 1;
    activeChunk = null;
  }

  const resetChunk = resetOversizedActiveChunk({
    activeChunk,
    nextEndBlock,
    chunkBlocks,
    offset,
  });
  activeChunk = resetChunk.activeChunk;
  nextEndBlock = resetChunk.nextEndBlock;

  try {
    while (chunksProcessed < maxChunks && nextEndBlock >= cutoffBlock) {
      const chunkEndBlock = activeChunk?.endBlock || nextEndBlock;
      const chunkStartBlock =
        activeChunk?.startBlock || Math.max(cutoffBlock, chunkEndBlock - chunkBlocks + 1);
      const startPage = activeChunk?.nextPage || 1;
      const pageResult = await fetchNativeAvaxTransactionsForAddressRange({
        address: target.address,
        startBlock: chunkStartBlock,
        endBlock: chunkEndBlock,
        startPage,
        offset,
        maxPages: maxPagesPerTarget,
        rateLimitMs,
      });
      const transfers = pageResult.transactions
        .map((transaction) =>
          normalizeSnowtraceNativeTxForLedgerTransfer(transaction, target, avaxPriceUsd),
        )
        .filter(Boolean);
      const ledgerEvents = buildLedgerEventsFromNativeAvaxTransfers(transfers, {
        avaxPriceUsd,
        sourceProvider: BACKFILL_PROVIDER,
        sourceFlow: NATIVE_AVAX_FLOW,
      });
      const writeStats = writeLedgerEvents(ledgerEvents);
      const contextStats = writeLedgerEventContextSnapshots(
        buildNativeAvaxContextSnapshots(ledgerEvents, target),
      );
      const timestamps = ledgerEvents
        .map((event) => event.block_timestamp_ms)
        .filter(Number.isFinite);

      pagesFetched += pageResult.pagesFetched;
      eventsDiscovered += ledgerEvents.length;
      eventsWritten += writeStats.inserted || 0;
      deduped += (writeStats.deduped || 0) + (contextStats.deduped || 0);
      blocksProcessed += chunkEndBlock - chunkStartBlock + 1;
      chunksProcessed += 1;
      oldestTimestampMs = minTimestamp(oldestTimestampMs, ...timestamps);
      newestTimestampMs = maxTimestamp(newestTimestampMs, ...timestamps);

      if (pageResult.incomplete) {
        incompleteReason = pageResult.incompleteReason;
        activeChunk = {
          startBlock: chunkStartBlock,
          endBlock: chunkEndBlock,
          nextPage: pageResult.nextPage,
        };
        break;
      }

      blocksCompleted += chunkEndBlock - chunkStartBlock + 1;
      completedThroughBlock = Math.min(completedThroughBlock, chunkStartBlock);
      activeChunk = null;
      nextEndBlock = chunkStartBlock - 1;

      if (rateLimitMs > 0) {
        await delay(rateLimitMs);
      }
    }

    if (nextEndBlock < cutoffBlock) {
      completionStatus = "complete";
      incompleteReason = null;
    }
  } catch (error) {
    completionStatus = "incomplete";
    incompleteReason = "error";
    lastError = error.message;
  }

  const estimatedCompletionPercent = estimateCompletion({
    latestBlock,
    cutoffBlock,
    nextEndBlock,
    activeChunk,
  });
  const cursor = {
    nextEndBlock,
    cutoffBlock,
    latestBlock,
    direction: "descending",
    completedThroughBlock,
    activeChunk,
    targetAddress: target.address,
  };

  recordSyncState(syncKey, {
    provider: BACKFILL_PROVIDER,
    assetSymbol: "AVAX",
    tokenAddress: null,
    cursor: JSON.stringify(cursor),
    lastCompleteBlock:
      Number.isFinite(completedThroughBlock) && completedThroughBlock <= latestBlock
        ? completedThroughBlock
        : null,
    oldestTimestampMs,
    newestTimestampMs,
    completenessStatus: completionStatus,
    lastError,
    metadata: {
      timeframe: windowKey,
      targetHours,
      targetAddress: target.address,
      targetLabel: target.label,
      targetType: target.entityType,
      incompleteReason,
      blocksProcessed,
      blocksCompleted,
      eventsDiscovered,
      eventsWritten,
      deduped,
      chunksProcessed,
      pagesFetched,
      chunkBlocks,
      estimatedCompletionPercent,
      cutoffBlock,
      latestBlock,
      nextEndBlock,
    },
  });

  return {
    success: !lastError,
    asset: "AVAX",
    targetAddress: target.address,
    targetLabel: target.label,
    targetType: target.entityType,
    blocksProcessed,
    blocksCompleted,
    eventsDiscovered,
    eventsWritten,
    deduped,
    oldestTimestamp: oldestTimestampMs ? new Date(oldestTimestampMs).toISOString() : null,
    newestTimestamp: newestTimestampMs ? new Date(newestTimestampMs).toISOString() : null,
    oldestTimestampMs,
    newestTimestampMs,
    estimatedCompletionPercent,
    completionStatus,
    completenessStatus: completionStatus,
    incompleteReason,
    cursor,
    chunksProcessed,
    pagesFetched,
    durationMs: Date.now() - startedAt,
    lastError,
  };
}

async function backfillAsset24h({
  asset,
  windowKey = "24h",
  targetHours = 24,
  cutoffBlock,
  latestBlock,
  cutoffTimestampSeconds,
  chunkBlocks,
  maxChunks,
  offset,
  maxPagesPerChunk,
  rateLimitMs,
  avaxPriceUsd,
}) {
  const startedAt = Date.now();
  const syncKey = getSyncKey(asset.symbol, windowKey);
  const previousState = getBackfillState(syncKey);
  let activeChunk =
    normalizeActiveChunk(previousState.cursor) ||
    recoverLegacyPageLimitedChunk(previousState.cursor, previousState.row);
  let nextEndBlock = Number(previousState.cursor?.nextEndBlock || latestBlock);
  let completedThroughBlock = Number(previousState.cursor?.completedThroughBlock || latestBlock + 1);
  let blocksProcessed = 0;
  let blocksCompleted = 0;
  let eventsDiscovered = 0;
  let eventsWritten = 0;
  let deduped = 0;
  let oldestTimestampMs = null;
  let newestTimestampMs = null;
  let chunksProcessed = 0;
  let pagesFetched = 0;
  let completionStatus = "incomplete";
  let incompleteReason = "chunk_limit";
  let lastError = null;

  const staleWindowCheckpoint =
    nextEndBlock < cutoffBlock || (activeChunk && activeChunk.endBlock < cutoffBlock);

  if (staleWindowCheckpoint) {
    nextEndBlock = latestBlock;
    completedThroughBlock = latestBlock + 1;
    activeChunk = null;
  }
  const resetChunk = resetOversizedActiveChunk({
    activeChunk,
    nextEndBlock,
    chunkBlocks,
    offset,
  });
  activeChunk = resetChunk.activeChunk;
  nextEndBlock = resetChunk.nextEndBlock;

  try {
    while (chunksProcessed < maxChunks && nextEndBlock >= cutoffBlock) {
      const chunkEndBlock = activeChunk?.endBlock || nextEndBlock;
      const chunkStartBlock =
        activeChunk?.startBlock || Math.max(cutoffBlock, chunkEndBlock - chunkBlocks + 1);
      const startPage = activeChunk?.nextPage || 1;
      const pageResult = await fetchTokenTransfersForBlockRange({
        asset,
        startBlock: chunkStartBlock,
        endBlock: chunkEndBlock,
        startPage,
        offset,
        maxPages: maxPagesPerChunk,
        rateLimitMs,
      });
      const ledgerEvents = pageResult.transfers
        .map((transfer) => normalizeSnowtraceTransferForLedger(transfer, asset, avaxPriceUsd))
        .filter(Boolean);
      const writeStats = writeLedgerEvents(ledgerEvents);
      const timestamps = ledgerEvents
        .map((event) => event.block_timestamp_ms)
        .filter(Number.isFinite);

      pagesFetched += pageResult.pagesFetched;
      eventsDiscovered += ledgerEvents.length;
      eventsWritten += writeStats.inserted || 0;
      deduped += writeStats.deduped || 0;
      blocksProcessed += chunkEndBlock - chunkStartBlock + 1;
      chunksProcessed += 1;
      oldestTimestampMs = minTimestamp(oldestTimestampMs, ...timestamps);
      newestTimestampMs = maxTimestamp(newestTimestampMs, ...timestamps);

      if (pageResult.incomplete) {
        incompleteReason = pageResult.incompleteReason;
        activeChunk = {
          startBlock: chunkStartBlock,
          endBlock: chunkEndBlock,
          nextPage: pageResult.nextPage,
        };
        break;
      }

      blocksCompleted += chunkEndBlock - chunkStartBlock + 1;
      completedThroughBlock = Math.min(completedThroughBlock, chunkStartBlock);
      activeChunk = null;
      nextEndBlock = chunkStartBlock - 1;

      if (rateLimitMs > 0) {
        await delay(rateLimitMs);
      }
    }

    if (nextEndBlock < cutoffBlock) {
      completionStatus = "complete";
      incompleteReason = null;
    }
  } catch (error) {
    completionStatus = "incomplete";
    incompleteReason = "error";
    lastError = error.message;
  }

  const estimatedCompletionPercent = estimateCompletion({
    latestBlock,
    cutoffBlock,
    nextEndBlock,
    activeChunk,
  });
  const cursor = {
    nextEndBlock,
    cutoffBlock,
    latestBlock,
    direction: "descending",
    completedThroughBlock,
    activeChunk,
  };

  recordSyncState(syncKey, {
    provider: BACKFILL_PROVIDER,
    assetSymbol: asset.symbol,
    tokenAddress: asset.address,
    cursor: JSON.stringify(cursor),
    lastCompleteBlock:
      Number.isFinite(completedThroughBlock) && completedThroughBlock <= latestBlock
        ? completedThroughBlock
        : null,
    oldestTimestampMs,
    newestTimestampMs,
    completenessStatus: completionStatus,
    lastError,
    metadata: {
      timeframe: windowKey,
      targetHours,
      incompleteReason,
      blocksProcessed,
      blocksCompleted,
      eventsDiscovered,
      eventsWritten,
      deduped,
      chunksProcessed,
      pagesFetched,
      chunkBlocks,
      estimatedCompletionPercent,
      cutoffBlock,
      latestBlock,
      nextEndBlock,
    },
  });

  return {
    success: !lastError,
    asset: asset.symbol,
    tokenAddress: asset.address,
    blocksProcessed,
    blocksCompleted,
    eventsDiscovered,
    eventsWritten,
    deduped,
    oldestTimestamp: oldestTimestampMs ? new Date(oldestTimestampMs).toISOString() : null,
    newestTimestamp: newestTimestampMs ? new Date(newestTimestampMs).toISOString() : null,
    estimatedCompletionPercent,
    completionStatus,
    incompleteReason,
    cursor,
    chunksProcessed,
    pagesFetched,
    durationMs: Date.now() - startedAt,
    lastError,
  };
}

async function fetchTokenTransfersForBlockRange({
  asset,
  startBlock,
  endBlock,
  startPage = 1,
  offset,
  maxPages,
  rateLimitMs,
}) {
  const transfers = [];
  let page = startPage;
  let pagesFetched = 0;
  let incomplete = false;
  let incompleteReason = null;
  let nextPage = null;
  let exhaustedRange = false;
  const maxSafePage = Math.max(1, Math.floor(ROUTESCAN_MAX_RESULT_WINDOW / offset));

  while (pagesFetched < maxPages) {
    if (page > maxSafePage) {
      incomplete = true;
      incompleteReason = "page_window_limit";
      nextPage = page;
      break;
    }

    const payload = await requestSnowtrace({
      module: "account",
      action: "tokentx",
      contractaddress: asset.address,
      startblock: String(startBlock),
      endblock: String(endBlock),
      page: String(page),
      offset: String(offset),
      sort: "asc",
    });
    const rows = Array.isArray(payload.result) ? payload.result : [];

    pagesFetched += 1;
    transfers.push(...rows);

    if (rows.length < offset) {
      exhaustedRange = true;
      break;
    }

    page += 1;
    if (pagesFetched < maxPages && rateLimitMs > 0) {
      await delay(rateLimitMs);
    }
  }

  if (!incomplete && pagesFetched >= maxPages && !exhaustedRange) {
    incomplete = true;
    incompleteReason = "page_limit";
    nextPage = page;
  }

  return {
    transfers,
    pagesFetched,
    incomplete,
    incompleteReason,
    nextPage,
  };
}

async function fetchNativeAvaxTransactionsForAddressRange({
  address,
  startBlock,
  endBlock,
  startPage = 1,
  offset,
  maxPages,
  rateLimitMs,
}) {
  const transactions = [];
  let page = startPage;
  let pagesFetched = 0;
  let incomplete = false;
  let incompleteReason = null;
  let nextPage = null;
  let exhaustedRange = false;
  const maxSafePage = Math.max(1, Math.floor(ROUTESCAN_MAX_RESULT_WINDOW / offset));

  while (pagesFetched < maxPages) {
    if (page > maxSafePage) {
      incomplete = true;
      incompleteReason = "page_window_limit";
      nextPage = page;
      break;
    }

    const payload = await requestSnowtrace({
      module: "account",
      action: "txlist",
      address,
      startblock: String(startBlock),
      endblock: String(endBlock),
      page: String(page),
      offset: String(offset),
      sort: "asc",
    });
    const rows = Array.isArray(payload.result) ? payload.result : [];

    pagesFetched += 1;
    transactions.push(...rows);

    if (rows.length < offset) {
      exhaustedRange = true;
      break;
    }

    page += 1;
    if (pagesFetched < maxPages && rateLimitMs > 0) {
      await delay(rateLimitMs);
    }
  }

  if (!incomplete && pagesFetched >= maxPages && !exhaustedRange) {
    incomplete = true;
    incompleteReason = "page_limit";
    nextPage = page;
  }

  return {
    transactions,
    pagesFetched,
    incomplete,
    incompleteReason,
    nextPage,
  };
}

function normalizeSnowtraceNativeTxForLedgerTransfer(transaction, target, avaxPriceUsd) {
  const txHash = normalizeHash(transaction.hash);
  const fromAddress = normalizeAddress(transaction.from);
  const toAddress = normalizeAddress(transaction.to);
  const timestampSeconds = Number(transaction.timeStamp);
  const timestampMs = Number.isFinite(timestampSeconds) ? timestampSeconds * 1000 : null;
  const amount = weiToAvax(transaction.value);

  if (
    !txHash ||
    !fromAddress ||
    !toAddress ||
    !timestampMs ||
    !(amount > 0) ||
    String(transaction.isError || "0") === "1"
  ) {
    return null;
  }

  const fromIdentity = resolveNativeTargetIdentity(fromAddress, target);
  const toIdentity = resolveNativeTargetIdentity(toAddress, target);

  return {
    txHash,
    from: fromAddress,
    to: toAddress,
    amount,
    usdValue: getUsdValue("WAVAX", amount, avaxPriceUsd),
    blockTimestamp: timestampMs,
    blockNumber: Number(transaction.blockNumber) || null,
    source: NATIVE_AVAX_FLOW,
    fromEntity: fromIdentity.label,
    toEntity: toIdentity.label,
    metadata: {
      targetAddress: target.address,
      targetLabel: target.label,
      targetType: target.entityType,
    },
  };
}

function buildNativeAvaxContextSnapshots(ledgerEvents = [], target = {}) {
  return ledgerEvents.map((event) => {
    const fromIdentity = resolveNativeTargetIdentity(event.from_address, target);
    const toIdentity = resolveNativeTargetIdentity(event.to_address, target);

    return {
      eventId: event.event_id,
      txHash: event.tx_hash,
      timestampMs: event.block_timestamp_ms,
      assetSymbol: "AVAX",
      assetBucket: "AVAX",
      usdValue: event.usd_value,
      classification: "native_avax_sync",
      identityVersion: "local-registry-v1",
      metadata: {
        sourceProvider: BACKFILL_PROVIDER,
        sourceFlow: NATIVE_AVAX_FLOW,
        targetAddress: target.address,
        targetLabel: target.label,
        targetType: target.entityType,
      },
      from: {
        address: event.from_address,
        ...fromIdentity,
      },
      to: {
        address: event.to_address,
        ...toIdentity,
      },
    };
  });
}

function summarizeNativeTargetCoverage({
  summaries = [],
  latestBlock,
  cutoffBlock,
  windowKey,
  targetHours,
  cutoffTimestampSeconds,
  chunkBlocks,
  maxTargets,
}) {
  const completedTargets = summaries.filter(
    (summary) => summary.completionStatus === "complete",
  ).length;
  const success = summaries.every((summary) => summary.success);
  const completionStatus =
    summaries.length > 0 && completedTargets === summaries.length && success
      ? "complete"
      : "incomplete";
  const incompleteReasons = [
    ...new Set(
      summaries
        .filter((summary) => summary.completionStatus !== "complete" || summary.lastError)
        .map((summary) => summary.incompleteReason || "target_incomplete"),
    ),
  ];
  const lastError = summaries.find((summary) => summary.lastError)?.lastError || null;

  return {
    windowKey,
    targetHours,
    cutoffTimestampSeconds,
    latestBlock,
    cutoffBlock,
    chunkBlocks,
    maxTargets,
    completedTargets,
    targetCompletionPercent: summaries.length
      ? Number(((completedTargets / summaries.length) * 100).toFixed(2))
      : 0,
    completionStatus,
    incompleteReason:
      completionStatus === "complete" ? null : incompleteReasons.join(",") || "target_limit",
    lastError,
    lastCompleteBlock: minFinite(...summaries.map((summary) => summary.cursor?.completedThroughBlock)),
    oldestTimestampMs: minFinite(...summaries.map((summary) => summary.oldestTimestampMs)),
    newestTimestampMs: maxFinite(...summaries.map((summary) => summary.newestTimestampMs)),
    blocksProcessed: sumField(summaries, "blocksProcessed"),
    blocksCompleted: sumField(summaries, "blocksCompleted"),
    eventsDiscovered: sumField(summaries, "eventsDiscovered"),
    eventsWritten: sumField(summaries, "eventsWritten"),
    deduped: sumField(summaries, "deduped"),
    pagesFetched: sumField(summaries, "pagesFetched"),
  };
}

function resetOversizedActiveChunk({ activeChunk, nextEndBlock, chunkBlocks, offset }) {
  if (!activeChunk) {
    return { activeChunk, nextEndBlock };
  }

  const activeRangeBlocks = activeChunk.endBlock - activeChunk.startBlock + 1;
  const maxSafePage = Math.max(1, Math.floor(ROUTESCAN_MAX_RESULT_WINDOW / offset));
  const exceedsRequestedChunk = activeRangeBlocks > chunkBlocks;
  const exceedsPageWindow = activeChunk.nextPage > maxSafePage;

  if (!exceedsRequestedChunk && !exceedsPageWindow) {
    return { activeChunk, nextEndBlock };
  }

  return {
    activeChunk: null,
    nextEndBlock: activeChunk.endBlock || nextEndBlock,
  };
}

async function getCurrentBlockNumber() {
  try {
    const payload = await requestSnowtrace({
      module: "proxy",
      action: "eth_blockNumber",
    });
    if (typeof payload.result === "string") {
      return parseInt(payload.result, 16);
    }
  } catch (_error) {
    // Fall through to timestamp lookup. Routescan-compatible explorers do not
    // always expose the proxy module consistently across free tiers.
  }

  return getBlockByTimestamp(Math.floor(Date.now() / 1000), "before");
}

async function getBlockByTimestamp(timestamp, closest = "before") {
  const payload = await requestSnowtrace({
    module: "block",
    action: "getblocknobytime",
    timestamp: String(timestamp),
    closest,
  });
  const blockNumber = Number(payload.result);
  if (!Number.isFinite(blockNumber) || blockNumber <= 0) {
    throw new Error(`Unable to resolve Snowtrace block for timestamp ${timestamp}`);
  }

  return blockNumber;
}

async function requestSnowtrace(params) {
  const url = new URL(getSnowtraceApiUrl());
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, value);
    }
  }

  if (snowtraceApiKey) {
    url.searchParams.set("apikey", snowtraceApiKey);
  }

  const response = await fetch(url, {
    headers: {
      accept: "application/json",
    },
  });

  if (!response.ok) {
    throw new Error(`Snowtrace request failed with HTTP ${response.status}`);
  }

  const payload = await response.json();
  const message = String(payload.message || "").toLowerCase();
  const result = payload.result;

  if (payload.status === "0" && !isEmptyResultMessage(message, result)) {
    throw new Error(`Snowtrace API error: ${payload.message || result || "unknown error"}`);
  }

  return payload;
}

function normalizeSnowtraceTransferForLedger(transfer, asset, avaxPriceUsd) {
  const txHash = normalizeHash(transfer.hash);
  const fromAddress = normalizeAddress(transfer.from);
  const toAddress = normalizeAddress(transfer.to);
  const timestampSeconds = Number(transfer.timeStamp);
  const amountRaw = Number(transfer.value || 0);
  const decimals = Number(transfer.tokenDecimal || asset.decimals || 18);
  const amount = amountRaw / 10 ** decimals;
  const timestampMs = Number.isFinite(timestampSeconds) ? timestampSeconds * 1000 : null;

  if (!txHash || !fromAddress || !toAddress || !timestampMs) {
    return null;
  }

  const symbol = normalizeAssetSymbol(transfer.tokenSymbol || asset.symbol, asset.symbol);
  const now = new Date().toISOString();
  const logIndex = transfer.logIndex ?? transfer.transactionIndex ?? "";

  return {
    event_id: [
      BACKFILL_PROVIDER,
      txHash,
      String(logIndex),
      fromAddress,
      toAddress,
      String(transfer.value || "0"),
    ].join(":"),
    tx_hash: txHash,
    log_index: String(logIndex),
    block_number: Number(transfer.blockNumber) || null,
    block_timestamp: new Date(timestampMs).toISOString(),
    block_timestamp_ms: timestampMs,
    asset_symbol: symbol,
    asset_bucket: getAssetBucket(symbol),
    token_address: normalizeAddress(transfer.contractAddress || asset.address),
    amount: Number.isFinite(amount) ? amount : 0,
    usd_value: getUsdValue(symbol, amount, avaxPriceUsd),
    from_address: fromAddress,
    to_address: toAddress,
    from_entity: "",
    to_entity: "",
    source_provider: BACKFILL_PROVIDER,
    source_flow: BACKFILL_FLOW,
    raw_json: safeStringify(transfer),
    discovered_at: now,
    last_seen_at: now,
  };
}

function getBackfillState(syncKey) {
  // Keep this intentionally dependency-light: sync_state diagnostics already
  // expose the checkpoint, and the write path can resume from it.
  try {
    const { getLedgerDiagnostics } = require("./ledgerService");
    const syncState = getLedgerDiagnostics().syncState || [];
    const row = syncState.find((entry) => entry.syncKey === syncKey);
    const cursor = row?.cursor ? JSON.parse(row.cursor) : null;
    return { row, cursor };
  } catch (_error) {
    return { row: null, cursor: null };
  }
}

function getSyncKey(assetSymbol, windowKey = "24h") {
  return `${BACKFILL_PROVIDER}:${normalizeBackfillWindow(windowKey)}:${assetSymbol}`;
}

function normalizeBackfillWindow(value) {
  const normalized = String(value || "30d").trim().toLowerCase();
  if (normalized === "24" || normalized === "24h" || normalized === "1d") {
    return "24h";
  }
  if (normalized === "7" || normalized === "7d") {
    return "7d";
  }
  if (normalized === "30" || normalized === "30d") {
    return "30d";
  }
  return "30d";
}

function normalizeActiveChunk(cursor) {
  const activeChunk = cursor?.activeChunk;
  if (!activeChunk) {
    return null;
  }

  const startBlock = Number(activeChunk.startBlock);
  const endBlock = Number(activeChunk.endBlock);
  const nextPage = Number(activeChunk.nextPage || 1);
  if (![startBlock, endBlock, nextPage].every(Number.isFinite)) {
    return null;
  }

  return {
    startBlock,
    endBlock,
    nextPage: Math.max(1, nextPage),
  };
}

function recoverLegacyPageLimitedChunk(cursor, row) {
  if (row?.incompleteReason !== "page_limit" || cursor?.activeChunk) {
    return null;
  }

  const nextEndBlock = Number(cursor?.nextEndBlock);
  const latestBlock = Number(cursor?.latestBlock);
  if (![nextEndBlock, latestBlock].every(Number.isFinite) || nextEndBlock >= latestBlock) {
    return null;
  }

  return {
    startBlock: nextEndBlock + 1,
    endBlock: latestBlock,
    nextPage: Number(row?.metadata?.pagesFetched || 2) + 1,
  };
}

function normalizeRequestedAssets(assets) {
  const hasExplicitAssets = assets !== undefined && assets !== null && String(assets).trim() !== "";
  const requested = Array.isArray(assets)
    ? assets
    : String(assets || "USDT,USDC,USDC.e,WAVAX")
        .split(",")
        .map((asset) => asset.trim())
        .filter(Boolean);
  const normalized = requested
    .map((asset) => TOKEN_ASSETS[normalizeRequestedAssetKey(asset)])
    .filter(Boolean);

  return normalized.length
    ? [...new Map(normalized.map((asset) => [asset.symbol, asset])).values()]
    : hasExplicitAssets
      ? []
      : [TOKEN_ASSETS.USDC, TOKEN_ASSETS.USDT];
}

function normalizeRequestedAssetSymbols(assets) {
  const requested = Array.isArray(assets)
    ? assets
    : String(assets || "AVAX,USDT,USDC,USDC.e,WAVAX")
        .split(",")
        .map((asset) => asset.trim())
        .filter(Boolean);
  const symbols = requested
    .map(normalizeRequestedAssetKey)
    .filter((symbol) => symbol === "AVAX" || TOKEN_ASSETS[symbol]);
  const fallback = ["AVAX", "USDT", "USDC", "USDC.e", "WAVAX"];
  return [...new Set(symbols.length ? symbols : fallback)];
}

function getNativeSyncKey(address, windowKey = "24h") {
  return [
    BACKFILL_PROVIDER,
    normalizeBackfillWindow(windowKey),
    "AVAX",
    normalizeAddress(address),
  ].join(":");
}

function buildLocalIdentityIndex() {
  const index = new Map();

  for (const [group, entry] of Object.entries(labeledWallets || {})) {
    const addresses = Array.isArray(entry.addresses) ? entry.addresses : [];
    for (const address of addresses) {
      const normalized = normalizeAddress(address);
      if (!normalized) {
        continue;
      }

      index.set(normalized, {
        address: normalized,
        label: entry.label || "",
        entityType: entry.type || "unknown",
        group,
        verified: true,
      });
    }
  }

  return index;
}

function normalizeNativeAvaxTargets(targets) {
  const explicitTargets = Array.isArray(targets)
    ? targets
    : String(targets || "")
        .split(",")
        .map((target) => target.trim())
        .filter(Boolean);
  const source = explicitTargets.length
    ? explicitTargets
    : [...LOCAL_IDENTITY_BY_ADDRESS.values()];
  const seen = new Set();

  return source
    .map((target) => {
      const address = normalizeAddress(typeof target === "string" ? target : target.address);
      if (!address || seen.has(address)) {
        return null;
      }
      seen.add(address);

      const localIdentity = LOCAL_IDENTITY_BY_ADDRESS.get(address) || {};
      const label = typeof target === "object" && target.label ? target.label : localIdentity.label;
      const entityType =
        typeof target === "object" && target.entityType
          ? target.entityType
          : localIdentity.entityType || "unknown";

      const isExchange = Boolean(
        (typeof target === "object" && target.isExchange) || entityType === "exchange",
      );
      const isWhale = Boolean(
        (typeof target === "object" && target.isWhale) ||
          (localIdentity.verified && entityType !== "exchange" && entityType !== "protocol"),
      );

      return {
        address,
        label: label || "",
        entityType,
        group: localIdentity.group || null,
        verified: Boolean(localIdentity.verified || (typeof target === "object" && target.verified)),
        isExchange,
        isWhale,
        source: typeof target === "object" ? target.source || null : null,
        score: Number(typeof target === "object" ? target.score || target.usdValue || 0 : 0),
        eventCount: Number(typeof target === "object" ? target.eventCount || 0 : 0),
        avaxHoldings: Number(typeof target === "object" ? target.avaxHoldings || 0 : 0),
        avaxValueUsd: Number(typeof target === "object" ? target.avaxValueUsd || 0 : 0),
        lastSeenMs: Number(typeof target === "object" ? target.lastSeenMs || 0 : 0),
      };
    })
    .filter(Boolean);
}

function rankNativeAvaxTargets(targets = []) {
  return targets
    .map((target, index) => ({
      ...target,
      _index: index,
      _rankScore:
        Number(target.score || 0) +
        Number(target.avaxValueUsd || 0) * 2 +
        Number(target.lastSeenMs || 0) / 1000000000 +
        (target.isExchange ? 50000 : 0) +
        (target.isWhale ? 40000 : 0) +
        (target.verified ? 10000 : 0),
    }))
    .sort((left, right) => right._rankScore - left._rankScore || left._index - right._index)
    .map(({ _index, _rankScore, ...target }) => target);
}

function resolveLocalIdentity(address) {
  const normalized = normalizeAddress(address);
  const entry = LOCAL_IDENTITY_BY_ADDRESS.get(normalized);
  const entityType = entry?.entityType || "unknown";
  const isInfrastructure = [
    "bridge",
    "contract",
    "lp",
    "protocol",
    "router",
    "staking",
    "token",
  ].includes(entityType);

  return {
    label: entry?.label || "",
    entityType,
    verified: Boolean(entry?.verified),
    isExchange: entityType === "exchange",
    isInfrastructure,
    isWhale: ["smart_wallet", "unknown_whale"].includes(entityType),
    avaxHoldings: null,
    avaxValueUsd: null,
  };
}

function resolveNativeTargetIdentity(address, target = {}) {
  const normalized = normalizeAddress(address);
  const localIdentity = resolveLocalIdentity(normalized);
  if (normalized && normalized === normalizeAddress(target.address)) {
    const entityType = target.entityType || localIdentity.entityType || "unknown";
    return {
      ...localIdentity,
      label: target.label || localIdentity.label || "",
      entityType,
      verified: Boolean(target.verified || localIdentity.verified),
      isExchange: Boolean(target.isExchange || entityType === "exchange" || localIdentity.isExchange),
      isInfrastructure: Boolean(target.isInfrastructure || localIdentity.isInfrastructure),
      isWhale: Boolean(target.isWhale || localIdentity.isWhale),
      avaxHoldings: Number(target.avaxHoldings || 0),
      avaxValueUsd: Number(target.avaxValueUsd || 0),
    };
  }

  return localIdentity;
}

function weiToAvax(value) {
  try {
    return Number(BigInt(String(value || "0"))) / 1e18;
  } catch (_error) {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric / 1e18 : 0;
  }
}

async function resolveNativeAvaxPrice() {
  try {
    const market = await getAvaxPriceUsd();
    const price = Number(market?.price);
    return Number.isFinite(price) && price > 0 ? price : null;
  } catch (_error) {
    return null;
  }
}

function minFinite(...values) {
  const valid = values.filter(Number.isFinite);
  return valid.length ? Math.min(...valid) : null;
}

function maxFinite(...values) {
  const valid = values.filter(Number.isFinite);
  return valid.length ? Math.max(...valid) : null;
}

function sumField(rows = [], field) {
  return rows.reduce((total, row) => total + Number(row?.[field] || 0), 0);
}

function orderAssetsForCoverageSync(assetSymbols = [], coverage = {}, windowKey = "30d") {
  const assetBySymbol = new Map(
    (Array.isArray(coverage.assets) ? coverage.assets : []).map((asset) => [asset.asset, asset]),
  );

  return [...assetSymbols].sort((left, right) => {
    const leftWindow = getCoverageWindow(assetBySymbol.get(left), windowKey);
    const rightWindow = getCoverageWindow(assetBySymbol.get(right), windowKey);
    const leftHealthy = isWindowHealthy(leftWindow);
    const rightHealthy = isWindowHealthy(rightWindow);

    if (leftHealthy !== rightHealthy) {
      return leftHealthy ? 1 : -1;
    }

    const leftCompletion = Number(leftWindow?.completionPercent || 0);
    const rightCompletion = Number(rightWindow?.completionPercent || 0);
    if (leftCompletion !== rightCompletion) {
      return leftCompletion - rightCompletion;
    }

    const leftEvents = Number(leftWindow?.events || 0);
    const rightEvents = Number(rightWindow?.events || 0);
    if (leftEvents !== rightEvents) {
      return leftEvents - rightEvents;
    }

    return assetSymbols.indexOf(left) - assetSymbols.indexOf(right);
  });
}

function getCoverageWindow(asset = {}, windowKey = "30d") {
  return (Array.isArray(asset.windows) ? asset.windows : []).find(
    (window) => window.timeframe === normalizeBackfillWindow(windowKey),
  );
}

function isWindowHealthy(window = null) {
  return (
    window &&
    window.syncHealth === "healthy" &&
    window.completenessStatus === "complete" &&
    Number(window.completionPercent || 0) >= 99.5
  );
}

function isCoverageHealthy(report = {}, assetSymbols = [], minCompletionPercent = 99.5) {
  const requested = new Set(assetSymbols);
  const assets = Array.isArray(report.assets)
    ? report.assets.filter((asset) => requested.has(asset.asset))
    : [];

  return (
    assets.length === requested.size &&
    assets.every((asset) =>
      asset.windows.every(
        (window) =>
          window.syncHealth === "healthy" &&
          window.completenessStatus === "complete" &&
          Number(window.completionPercent || 0) >= minCompletionPercent,
      ),
    )
  );
}

function summarizeCoverageReport(report = {}, assetSymbols = []) {
  const requested = new Set(assetSymbols);
  const assets = Array.isArray(report.assets)
    ? report.assets.filter((asset) => requested.has(asset.asset))
    : [];

  return {
    enabled: report.enabled !== false,
    overallHealth: report.overallHealth || "unknown",
    readiness: summarizeReadiness(report.readiness),
    asOf: report.asOf || null,
    assets: assets.map((asset) => ({
      asset: asset.asset,
      coverageHealth: asset.coverageHealth,
      totalLedgerEvents: asset.totalLedgerEvents,
      oldestTimestamp: asset.oldestTimestamp,
      newestTimestamp: asset.newestTimestamp,
      windows: asset.windows.map((window) => ({
        timeframe: window.timeframe,
        completionPercent: window.completionPercent,
        oldestEvent: window.oldestTimestamp,
        newestEvent: window.newestTimestamp,
        expectedCutoff: window.expectedCutoff || window.cutoff,
        actualCutoff: window.actualCutoff || window.oldestTimestamp,
        syncHealth: window.syncHealth,
        completenessStatus: window.completenessStatus,
        missingGapHours: window.missingGapHours,
        remainingCoveragePercent: window.remainingCoveragePercent,
        estimatedRemainingWork: window.estimatedRemainingWork,
        incompleteReason: window.incompleteReason,
        events: window.events,
        usdValue: window.usdValue,
      })),
    })),
  };
}

function summarizeReadiness(readiness = null) {
  if (!readiness) {
    return null;
  }

  return {
    ready: Boolean(readiness.ready),
    readinessScore: Number(readiness.readinessScore || 0),
    minCompletionPercent: readiness.minCompletionPercent,
    summary: readiness.summary || null,
    blockers: Array.isArray(readiness.blockers)
      ? readiness.blockers.slice(0, 8).map((blocker) => ({
          asset: blocker.asset,
          timeframe: blocker.timeframe,
          syncHealth: blocker.syncHealth,
          completenessStatus: blocker.completenessStatus,
          completionPercent: blocker.completionPercent,
          incompleteReason: blocker.incompleteReason,
          missingGapHours: blocker.missingGapHours,
          events: blocker.events,
        }))
      : [],
  };
}

function summarizeBackfillResult(result = {}) {
  return {
    success: result.success,
    provider: result.provider,
    timeframe: result.timeframe,
    cutoffTimestamp: result.cutoffTimestamp,
    durationMs: result.durationMs,
    assets: Array.isArray(result.assets)
      ? result.assets.map((asset) => ({
          asset: asset.asset,
          success: asset.success,
          status: asset.status,
          completionStatus: asset.completenessStatus || asset.completionStatus,
          incompleteReason: asset.incompleteReason,
          blocksProcessed: asset.blocksProcessed,
          eventsDiscovered: asset.eventsDiscovered,
          eventsWritten: asset.eventsWritten,
          dedupedEvents: asset.dedupedEvents ?? asset.deduped,
          oldestTimestamp: asset.oldestTimestamp,
          newestTimestamp: asset.newestTimestamp,
          estimatedCompletionPercent: asset.estimatedCompletionPercent,
          durationMs: asset.durationMs,
          error: asset.error,
        }))
      : [],
  };
}

function normalizeRequestedAssetKey(asset) {
  const value = String(asset || "").trim();
  const compact = value.replace(/[^a-z0-9]/gi, "").toUpperCase();
  if (compact === "USDCE") {
    return "USDC.e";
  }
  return value.toUpperCase();
}

function getSnowtraceApiUrl() {
  if (
    process.env.SNOWTRACE_ROUTESCAN_API_URL ||
    !snowtraceApiUrl ||
    snowtraceApiUrl.includes("api.snowtrace.io")
  ) {
    return ROUTESCAN_SNOWTRACE_API;
  }

  return snowtraceApiUrl;
}

function isEmptyResultMessage(message, result) {
  return (
    message.includes("no transactions") ||
    message.includes("no records") ||
    (Array.isArray(result) && result.length === 0)
  );
}

function normalizeAssetSymbol(symbol, fallback) {
  const value = String(symbol || fallback || "").trim();
  const lower = value.toLowerCase();
  if (lower === "usdt" || lower === "usdt.e" || lower === "usdtet") {
    return "USDT";
  }
  if (lower === "usdc") {
    return "USDC";
  }
  if (lower === "usdce" || lower === "usdc.e") {
    return "USDC.e";
  }
  if (lower === "wavax") {
    return "WAVAX";
  }
  return value || fallback;
}

function getAssetBucket(symbol) {
  if (symbol === "WAVAX") {
    return "AVAX";
  }
  if (symbol === "USDC.e") {
    return "USDC";
  }
  return symbol;
}

async function resolveAvaxPriceForAssets(assets = []) {
  if (!assets.some((asset) => asset.symbol === "WAVAX")) {
    return null;
  }

  try {
    const market = await getAvaxPriceUsd();
    const price = Number(market?.price);
    return Number.isFinite(price) && price > 0 ? price : null;
  } catch (_error) {
    return null;
  }
}

function getUsdValue(symbol, amount, avaxPriceUsd) {
  if (["USDT", "USDC", "USDC.e"].includes(symbol)) {
    return Number.isFinite(amount) ? amount : 0;
  }
  if (symbol === "WAVAX") {
    const price = Number(avaxPriceUsd);
    return Number.isFinite(amount) && Number.isFinite(price) && price > 0 ? amount * price : 0;
  }
  return 0;
}

function normalizeAddress(value = "") {
  const normalized = String(value || "").trim().toLowerCase();
  return /^0x[a-f0-9]{40}$/.test(normalized) ? normalized : "";
}

function normalizeHash(value = "") {
  const normalized = String(value || "").trim().toLowerCase();
  return /^0x[a-f0-9]{64}$/.test(normalized) ? normalized : "";
}

function minTimestamp(current, ...values) {
  const valid = values.filter(Number.isFinite);
  if (!valid.length) {
    return current;
  }
  return current ? Math.min(current, ...valid) : Math.min(...valid);
}

function maxTimestamp(current, ...values) {
  const valid = values.filter(Number.isFinite);
  if (!valid.length) {
    return current;
  }
  return current ? Math.max(current, ...valid) : Math.max(...valid);
}

function estimateCompletion({ latestBlock, cutoffBlock, nextEndBlock, activeChunk }) {
  const totalBlocks = Math.max(1, latestBlock - cutoffBlock + 1);
  const effectiveNextEndBlock = activeChunk?.endBlock || nextEndBlock;
  const remainingBlocks = Math.max(0, effectiveNextEndBlock - cutoffBlock + 1);
  const processedBlocks = Math.max(0, totalBlocks - remainingBlocks);
  return Math.max(0, Math.min(100, Number(((processedBlocks / totalBlocks) * 100).toFixed(2))));
}

function getPositiveIntegerEnv(name, fallback) {
  return getPositiveInteger(process.env[name], fallback);
}

function getPositiveInteger(value, fallback) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : fallback;
}

function getPositiveNumber(value, fallback) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : fallback;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function safeStringify(value) {
  try {
    return JSON.stringify(value);
  } catch (_error) {
    return "{}";
  }
}

module.exports = {
  getBackfillTargets,
  getNativeAvaxBackfillTargets,
  runSnowtraceCoverageSync,
  runSnowtraceHistoricalBackfill,
  runSnowtraceNativeAvaxBackfill,
  runSnowtrace24hBackfill,
};
