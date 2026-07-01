const express = require("express");
const {
  getHighValueActivityIntelligence,
  getLedgerHeroComparison,
  getWhaleIntelligence,
  resolveTimeframe,
} = require("../services/whaleService");
const {
  getLedgerContextDiagnostics,
  getLedgerCoverageReport,
  getLedgerDiagnostics,
} = require("../services/ledgerService");
const {
  runSnowtrace24hBackfill,
  runSnowtraceCoverageSync,
  runSnowtraceHistoricalBackfill,
  runSnowtraceNativeAvaxBackfill,
} = require("../services/snowtraceBackfillService");

const router = express.Router();

router.get("/ledger/diagnostics", (_req, res) => {
  res.json(getLedgerDiagnostics());
});

router.get("/ledger/coverage", (_req, res) => {
  res.json(getLedgerCoverageReport());
});

router.get("/ledger/context-diagnostics", (_req, res) => {
  res.json(getLedgerContextDiagnostics());
});

router.get("/ledger/hero-comparison", async (req, res) => {
  try {
    const timeframe = resolveTimeframe(req.query.timeframe || "24h");
    const payload = await getLedgerHeroComparison(timeframe);
    res.json(payload);
  } catch (error) {
    res.status(502).json({
      success: false,
      error: "Unable to compare ledger-derived Hero intelligence",
      detail: error.message,
      updatedAt: new Date().toISOString(),
    });
  }
});

router.post("/ledger/backfill/snowtrace/24h", async (req, res) => {
  try {
    const payload = await runSnowtrace24hBackfill({
      assets: req.body?.assets || req.query.assets,
      maxChunks: req.body?.maxChunks || req.query.maxChunks,
      chunkBlocks: req.body?.chunkBlocks || req.query.chunkBlocks,
      maxPagesPerChunk: req.body?.maxPagesPerChunk || req.query.maxPagesPerChunk,
      offset: req.body?.offset || req.query.offset,
      rateLimitMs: req.body?.rateLimitMs || req.query.rateLimitMs,
    });
    res.json(payload);
  } catch (error) {
    res.status(502).json({
      success: false,
      error: "Unable to run Snowtrace ledger backfill",
      detail: error.message,
      updatedAt: new Date().toISOString(),
    });
  }
});

router.post("/ledger/sync/snowtrace", async (req, res) => {
  try {
    const payload = await runSnowtraceHistoricalBackfill({
      assets: req.body?.assets || req.query.assets,
      window: req.body?.window || req.query.window || req.body?.timeframe || req.query.timeframe,
      maxChunks: req.body?.maxChunks || req.query.maxChunks,
      chunkBlocks: req.body?.chunkBlocks || req.query.chunkBlocks,
      maxPagesPerChunk: req.body?.maxPagesPerChunk || req.query.maxPagesPerChunk,
      offset: req.body?.offset || req.query.offset,
      rateLimitMs: req.body?.rateLimitMs || req.query.rateLimitMs,
    });
    res.json({
      ...payload,
      coverage: getLedgerCoverageReport(),
    });
  } catch (error) {
    res.status(502).json({
      success: false,
      error: "Unable to run Snowtrace ledger historical sync",
      detail: error.message,
      updatedAt: new Date().toISOString(),
    });
  }
});

router.post("/ledger/sync/native-avax", async (req, res) => {
  try {
    const payload = await runSnowtraceNativeAvaxBackfill({
      window: req.body?.window || req.query.window || req.body?.timeframe || req.query.timeframe,
      maxTargets: req.body?.maxTargets || req.query.maxTargets,
      targets: req.body?.targets || req.query.targets,
      addresses: req.body?.addresses || req.query.addresses,
      maxChunks: req.body?.maxChunks || req.query.maxChunks,
      chunkBlocks: req.body?.chunkBlocks || req.query.chunkBlocks,
      maxPagesPerTarget: req.body?.maxPagesPerTarget || req.query.maxPagesPerTarget,
      maxPagesPerChunk: req.body?.maxPagesPerChunk || req.query.maxPagesPerChunk,
      offset: req.body?.offset || req.query.offset,
      rateLimitMs: req.body?.rateLimitMs || req.query.rateLimitMs,
    });
    res.json({
      ...payload,
      coverage: getLedgerCoverageReport(),
    });
  } catch (error) {
    res.status(502).json({
      success: false,
      error: "Unable to run native AVAX ledger sync",
      detail: error.message,
      updatedAt: new Date().toISOString(),
    });
  }
});

router.post("/ledger/sync/coverage", async (req, res) => {
  try {
    const payload = await runSnowtraceCoverageSync({
      assets: req.body?.assets || req.query.assets,
      window: req.body?.window || req.query.window || req.body?.timeframe || req.query.timeframe,
      maxIterations: req.body?.maxIterations || req.query.maxIterations,
      maxRuntimeMs: req.body?.maxRuntimeMs || req.query.maxRuntimeMs,
      maxMinutes: req.body?.maxMinutes || req.query.maxMinutes,
      minCompletionPercent: req.body?.minCompletionPercent || req.query.minCompletionPercent,
      freshnessGraceMs: req.body?.freshnessGraceMs || req.query.freshnessGraceMs,
      maxChunks: req.body?.maxChunks || req.query.maxChunks,
      chunkBlocks: req.body?.chunkBlocks || req.query.chunkBlocks,
      maxPagesPerChunk: req.body?.maxPagesPerChunk || req.query.maxPagesPerChunk,
      maxPagesPerTarget: req.body?.maxPagesPerTarget || req.query.maxPagesPerTarget,
      maxTargets: req.body?.maxTargets || req.query.maxTargets,
      targets: req.body?.targets || req.query.targets,
      addresses: req.body?.addresses || req.query.addresses,
      offset: req.body?.offset || req.query.offset,
      rateLimitMs: req.body?.rateLimitMs || req.query.rateLimitMs,
    });
    res.json(payload);
  } catch (error) {
    res.status(502).json({
      success: false,
      error: "Unable to run ledger coverage sync",
      detail: error.message,
      updatedAt: new Date().toISOString(),
    });
  }
});

router.get("/activity", async (_req, res) => {
  try {
    const payload = await getHighValueActivityIntelligence();
    res.json(payload);
  } catch (error) {
    res.status(502).json({
      success: false,
      error: "Unable to load Avalanche high-value activity",
      detail: error.message,
      updatedAt: new Date().toISOString(),
      highValueActivity: [],
    });
  }
});

router.get("/", async (req, res) => {
  const routeStartedAt = Date.now();
  try {
    const timeframe = resolveTimeframe(req.query.timeframe);
    const includePerformance = req.query.perf === "1" || req.query.debug === "perf";
    const forceRefresh = includePerformance && (req.query.force === "1" || req.query.fresh === "1");
    const serviceStartedAt = Date.now();
    const payload = await getWhaleIntelligence(timeframe, {
      includePerformance,
      forceRefresh,
    });

    if (includePerformance) {
      const responseStartedAt = Date.now();
      const responsePayload = {
        ...payload,
        performance: {
          ...(payload.performance || {}),
          route: {
            timeframe,
            forceRefresh,
            serviceMs: Date.now() - serviceStartedAt,
            routeTotalBeforeSerializationMs: Date.now() - routeStartedAt,
          },
        },
      };
      const responseBody = JSON.stringify(responsePayload);
      responsePayload.performance.route.serializationMs = Date.now() - responseStartedAt;
      res.type("application/json").send(JSON.stringify(responsePayload));
      return;
    }

    res.json(payload);
  } catch (error) {
    res.status(502).json({
      success: false,
      error: "Unable to load Avalanche whale intelligence",
      detail: error.message,
      updatedAt: new Date().toISOString(),
      whales: [],
      chart: [],
      spotlights: [],
      marketPulse: [],
    });
  }
});

module.exports = router;
