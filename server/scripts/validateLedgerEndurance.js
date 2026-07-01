const { getLedgerCoverageReport } = require("../services/ledgerService");
const { runSnowtraceCoverageSync } = require("../services/snowtraceBackfillService");

const DEFAULT_ASSETS = "AVAX,USDT,USDC,USDC.e,WAVAX";
const WINDOWS = ["24h", "7d", "30d"];

function parseArgs(argv) {
  return argv.reduce((args, arg) => {
    if (!arg.startsWith("--")) {
      return args;
    }

    const [rawKey, ...rawValue] = arg.slice(2).split("=");
    const key = rawKey.replace(/-([a-z])/g, (_match, char) => char.toUpperCase());
    args[key] = rawValue.length ? rawValue.join("=") : true;
    return args;
  }, {});
}

function splitAssets(value = DEFAULT_ASSETS) {
  return String(value || DEFAULT_ASSETS)
    .split(",")
    .map((asset) => asset.trim())
    .filter(Boolean);
}

function toNumber(value, fallback) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function round(value, digits = 2) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return 0;
  }
  return Number(numeric.toFixed(digits));
}

function compactCoverage(report = {}, assetSymbols = splitAssets()) {
  const requested = new Set(assetSymbols);
  const assets = Array.isArray(report.assets)
    ? report.assets.filter((asset) => requested.has(asset.asset))
    : [];

  return {
    enabled: report.enabled !== false,
    overallHealth: report.overallHealth || "unknown",
    asOf: report.asOf || report.updatedAt || new Date().toISOString(),
    readiness: compactReadiness(report.readiness),
    assets: assets.map(compactAssetCoverage),
  };
}

function compactReadiness(readiness = null) {
  if (!readiness) {
    return {
      ready: false,
      readinessScore: 0,
      readyChecks: 0,
      totalChecks: 0,
      unhealthyAssets: [],
    };
  }

  return {
    ready: Boolean(readiness.ready),
    readinessScore: round(readiness.readinessScore),
    readyChecks: Number(readiness.summary?.readyChecks || 0),
    totalChecks: Number(readiness.summary?.totalChecks || 0),
    unhealthyAssets: readiness.summary?.unhealthyAssets || [],
  };
}

function compactAssetCoverage(asset = {}) {
  return {
    asset: asset.asset,
    coverageHealth: asset.coverageHealth || "unknown",
    totalLedgerEvents: Number(asset.totalLedgerEvents || 0),
    oldestTimestamp: asset.oldestTimestamp || null,
    newestTimestamp: asset.newestTimestamp || null,
    windows: (asset.windows || []).map((window) => ({
      timeframe: window.timeframe,
      events: Number(window.events || 0),
      usdValue: round(window.usdValue),
      completionPercent: round(window.completionPercent),
      syncHealth: window.syncHealth || "unknown",
      completenessStatus: window.completenessStatus || "unknown",
      oldestEvent: window.oldestTimestamp || null,
      newestEvent: window.newestTimestamp || null,
      expectedCutoff: window.expectedCutoff || window.cutoff || null,
      actualCutoff: window.actualCutoff || window.oldestTimestamp || null,
      missingGapHours: round(window.missingGapHours),
      remainingCoveragePercent: round(window.remainingCoveragePercent),
      estimatedRemainingWork: window.estimatedRemainingWork || null,
      incompleteReason: window.incompleteReason || null,
    })),
  };
}

function summarizeSyncRun(syncResult = {}) {
  if (Array.isArray(syncResult.assetRuns)) {
    return summarizeSplitAssetSyncRun(syncResult);
  }

  const summary = {
    success: syncResult.success !== false,
    complete: Boolean(syncResult.complete),
    stoppedReason: syncResult.stoppedReason || null,
    durationMs: Number(syncResult.durationMs || 0),
    eventsDiscovered: 0,
    eventsWritten: 0,
    dedupedEvents: 0,
    blocksProcessed: 0,
    failures: [],
  };

  for (const iteration of syncResult.iterations || []) {
    for (const run of iteration.sync?.runs || []) {
      for (const asset of run.assets || []) {
        summary.eventsDiscovered += Number(asset.eventsDiscovered || 0);
        summary.eventsWritten += Number(asset.eventsWritten || 0);
        summary.dedupedEvents += Number(asset.dedupedEvents || 0);
        summary.blocksProcessed += Number(asset.blocksProcessed || 0);

        if (asset.success === false || asset.error) {
          summary.failures.push({
            asset: asset.asset,
            status: asset.status || asset.completionStatus || "failed",
            reason: asset.incompleteReason || asset.error || "unknown",
          });
        }
      }
    }
  }

  return summary;
}

function summarizeSplitAssetSyncRun(syncResult = {}) {
  const summary = {
    success: syncResult.success !== false,
    complete: Boolean(syncResult.complete),
    stoppedReason: syncResult.stoppedReason || null,
    durationMs: Number(syncResult.durationMs || 0),
    eventsDiscovered: 0,
    eventsWritten: 0,
    dedupedEvents: 0,
    blocksProcessed: 0,
    failures: [],
  };

  for (const assetRun of syncResult.assetRuns || []) {
    if (assetRun.skipped) {
      summary.failures.push({
        asset: assetRun.asset,
        status: "skipped",
        reason: assetRun.reason || "iteration_budget_exhausted",
      });
      continue;
    }

    const assetSummary = summarizeSyncRun(assetRun.result || {});
    summary.eventsDiscovered += assetSummary.eventsDiscovered;
    summary.eventsWritten += assetSummary.eventsWritten;
    summary.dedupedEvents += assetSummary.dedupedEvents;
    summary.blocksProcessed += assetSummary.blocksProcessed;
    summary.failures.push(
      ...assetSummary.failures.map((failure) => ({
        ...failure,
        asset: failure.asset || assetRun.asset,
      })),
    );
  }

  return summary;
}

function buildIterationReport(iteration, before, after, syncResult) {
  const sync = summarizeSyncRun(syncResult);
  return {
    iteration,
    readiness: {
      before: before.readiness.readinessScore,
      after: after.readiness.readinessScore,
      delta: round(after.readiness.readinessScore - before.readiness.readinessScore),
      ready: after.readiness.ready,
      checks: `${after.readiness.readyChecks}/${after.readiness.totalChecks}`,
    },
    throughput: {
      durationMs: sync.durationMs,
      blocksProcessed: sync.blocksProcessed,
      eventsDiscovered: sync.eventsDiscovered,
      eventsWritten: sync.eventsWritten,
      dedupedEvents: sync.dedupedEvents,
      eventsWrittenPerMinute:
        sync.durationMs > 0 ? round((sync.eventsWritten / sync.durationMs) * 60000) : 0,
      stoppedReason: sync.stoppedReason,
      failures: sync.failures,
    },
    coverageTrend: buildCoverageTrend(before, after, sync),
  };
}

function buildCoverageTrend(before, after, sync) {
  const beforeLookup = flattenWindows(before);
  const afterLookup = flattenWindows(after);
  return after.assets.map((asset) => ({
    asset: asset.asset,
    windows: asset.windows.map((window) => {
      const beforeWindow = beforeLookup.get(`${asset.asset}:${window.timeframe}`) || {};
      return {
        timeframe: window.timeframe,
        completionPercent: {
          before: round(beforeWindow.completionPercent),
          after: round(window.completionPercent),
          delta: round(window.completionPercent - Number(beforeWindow.completionPercent || 0)),
        },
        events: {
          before: Number(beforeWindow.events || 0),
          after: Number(window.events || 0),
          delta: Number(window.events || 0) - Number(beforeWindow.events || 0),
        },
        oldestEvent: window.oldestEvent,
        newestEvent: window.newestEvent,
        expectedCutoff: window.expectedCutoff,
        actualCutoff: window.actualCutoff,
        missingGapHours: {
          before: round(beforeWindow.missingGapHours),
          after: round(window.missingGapHours),
          delta: round(window.missingGapHours - Number(beforeWindow.missingGapHours || 0)),
        },
        syncHealth: window.syncHealth,
        completenessStatus: window.completenessStatus,
        incompleteReason: window.incompleteReason,
        bottleneck: inferBottleneck(window, sync),
        eta: estimateEta(beforeWindow, window, sync.durationMs),
      };
    }),
  }));
}

function flattenWindows(snapshot = {}) {
  const lookup = new Map();
  for (const asset of snapshot.assets || []) {
    for (const window of asset.windows || []) {
      lookup.set(`${asset.asset}:${window.timeframe}`, window);
    }
  }
  return lookup;
}

function inferBottleneck(window = {}, sync = {}) {
  const reason = String(window.incompleteReason || "").toLowerCase();
  const work = String(window.estimatedRemainingWork || "").toLowerCase();

  if (window.syncHealth === "healthy" && window.completenessStatus === "complete") {
    return "healthy";
  }
  if (reason.includes("rate_limited") || sync.failures.some((failure) => /rate/i.test(failure.reason))) {
    return "provider_rate_limits";
  }
  if (reason.includes("page_limit") || reason.includes("result_window")) {
    return "api_pagination";
  }
  if (reason.includes("chunk_limit")) {
    return "chunk_budget";
  }
  if (reason.includes("runtime") || reason.includes("time_budget")) {
    return "time_budget";
  }
  if (reason.includes("stale_newest_event") || work.includes("refresh_recent_head")) {
    return "recent_head_refresh";
  }
  if (reason.includes("cutoff_not_reached") || work.includes("backfill_to_cutoff")) {
    return "historical_depth";
  }
  if (reason.includes("no_events")) {
    return "missing_discovery_or_no_recent_events";
  }
  return "unknown";
}

function estimateEta(beforeWindow = {}, afterWindow = {}, durationMs = 0) {
  const beforeGap = Number(beforeWindow.missingGapHours);
  const afterGap = Number(afterWindow.missingGapHours);
  if (!Number.isFinite(beforeGap) || !Number.isFinite(afterGap) || durationMs <= 0) {
    return null;
  }

  const closedGapHours = beforeGap - afterGap;
  if (closedGapHours <= 0 || afterGap <= 0) {
    return null;
  }

  const remainingMs = (afterGap / closedGapHours) * durationMs;
  return {
    estimatedMinutes: Math.ceil(remainingMs / 60000),
    basisGapClosedHours: round(closedGapHours),
  };
}

function pickSyncOptions(args, assets, window, perIterationRuntimeMs) {
  return {
    assets,
    window,
    maxIterations: 1,
    maxRuntimeMs: perIterationRuntimeMs,
    minCompletionPercent: args.minCompletionPercent,
    freshnessGraceMs: args.freshnessGraceMs,
    maxChunks: args.maxChunks,
    chunkBlocks: args.chunkBlocks,
    maxPagesPerChunk: args.maxPagesPerChunk,
    maxPagesPerTarget: args.maxPagesPerTarget,
    maxTargets: args.maxTargets,
    targets: args.targets,
    addresses: args.addresses,
    offset: args.offset,
    rateLimitMs: args.rateLimitMs,
  };
}

async function runEnduranceIteration(args, assets, window, perIterationRuntimeMs) {
  if (args.assetMode === "combined") {
    return runSnowtraceCoverageSync(pickSyncOptions(args, assets, window, perIterationRuntimeMs));
  }

  const startedAt = Date.now();
  const minimumAssetBudgetMs = Math.max(5000, toNumber(args.minimumAssetBudgetMs, 15000));
  const assetRuns = [];

  for (const asset of assets) {
    const elapsedMs = Date.now() - startedAt;
    const remainingMs = perIterationRuntimeMs - elapsedMs;

    if (remainingMs < minimumAssetBudgetMs) {
      assetRuns.push({
        asset,
        skipped: true,
        reason: "iteration_budget_exhausted",
        remainingMs,
      });
      continue;
    }

    const result = await runSnowtraceCoverageSync(
      pickSyncOptions(args, [asset], window, Math.max(minimumAssetBudgetMs, remainingMs)),
    );
    assetRuns.push({ asset, result });
  }

  const complete = assetRuns.every((assetRun) => assetRun.result?.complete === true);
  return {
    success: assetRuns.every((assetRun) => assetRun.skipped || assetRun.result?.success !== false),
    complete,
    stoppedReason: complete
      ? "coverage_healthy"
      : assetRuns.some((assetRun) => assetRun.skipped)
        ? "iteration_budget_exhausted"
        : "iteration_limit",
    durationMs: Date.now() - startedAt,
    assetRuns,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const assets = splitAssets(args.assets);
  const window = args.window || args.timeframe || "30d";
  const iterations = Math.max(1, toNumber(args.iterations || args.maxIterations, 1));
  const perIterationRuntimeMs = Math.max(
    1000,
    toNumber(args.perIterationRuntimeMs || args.maxRuntimeMs, 60000),
  );
  const startedAt = Date.now();
  const reports = [];

  let coverage = compactCoverage(
    getLedgerCoverageReport({ freshnessGraceMs: args.freshnessGraceMs }),
    assets,
  );

  if (args.reportOnly) {
    console.log(
      JSON.stringify(
        {
          success: true,
          mode: "ledger_endurance_report",
          assets,
          coverage,
          updatedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
    );
    return;
  }

  for (let iteration = 1; iteration <= iterations; iteration += 1) {
    const before = coverage;
    const syncResult = await runEnduranceIteration(args, assets, window, perIterationRuntimeMs);
    const after = compactCoverage(
      getLedgerCoverageReport({ freshnessGraceMs: args.freshnessGraceMs }),
      assets,
    );

    reports.push(buildIterationReport(iteration, before, after, syncResult));
    coverage = after;

    if (coverage.readiness.ready) {
      break;
    }
  }

  console.log(
    JSON.stringify(
      {
        success: true,
        mode: "ledger_endurance_validation",
        assets,
        syncWindow: window,
        iterationsRequested: iterations,
        iterationsRun: reports.length,
        durationMs: Date.now() - startedAt,
        finalReadiness: coverage.readiness,
        reports,
        updatedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error(
    JSON.stringify(
      {
        success: false,
        error: error.message,
        stack: error.stack,
        updatedAt: new Date().toISOString(),
      },
      null,
      2,
    ),
  );
  process.exitCode = 1;
});
