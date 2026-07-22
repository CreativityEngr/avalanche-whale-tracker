require("../config/env");

const { createFoundationRuntime } = require("../bootstrap/foundationRuntime");
const { LedgerHeroShadowService } = require("../application/services/ledgerHeroShadowService");
const { runMigrations } = require("../infrastructure/db/migrationRunner");

async function main() {
  const runtime = createFoundationRuntime();
  try {
    await runMigrations(runtime.pool);
    const { summary, readOnly, timeframes } = parseArgs(process.argv.slice(2));
    const shadow = new LedgerHeroShadowService({
      pool: runtime.pool,
      maturity: runtime.maturity,
    });
    const report = await shadow.runComparison({
      timeframes: timeframes.length ? timeframes : undefined,
      generateSnapshots: !readOnly,
    });
    console.log(JSON.stringify(summary ? summarizeReport(report) : report, null, 2));
  } finally {
    await runtime.close();
  }
}

function parseArgs(args) {
  return {
    summary: args.includes("--summary"),
    readOnly: args.includes("--read-only"),
    timeframes: args.filter((arg) => arg !== "--summary" && arg !== "--read-only"),
  };
}

function summarizeReport(report) {
  return {
    generatedAt: report.generatedAt,
    success: report.success,
    snapshotRun: {
      success: report.success,
      generatedSnapshots: report.generatedSnapshots,
      generationSkipped: report.generationSkipped,
      durationMs: report.durationMs,
    },
    comparisons: (report.comparisons || []).map((comparison) => ({
      timeframe: comparison.timeframe,
      ledger: summarizeHero(comparison.ledger),
      legacy: summarizeHero(comparison.legacy),
      deltas: comparison.deltas,
      coverage: summarizeCoverage(comparison.coverage),
      verdict: comparison.verdict,
    })),
    migrationRecommendation: report.migrationRecommendation,
  };
}

function summarizeHero(hero) {
  if (!hero || hero.ok === false) {
    return {
      ok: false,
      error: hero && hero.error ? hero.error : "unavailable",
    };
  }

  return {
    ok: true,
    totalUsd: hero.totalUsd,
    eventCount: hero.eventCount,
    coverageStatus: hero.coverageStatus,
    completenessScore: hero.completenessScore,
    assets: (hero.assets || []).map((asset) => ({
      symbol: asset.symbol,
      usdValue: asset.usdValue,
      percentage: asset.percentage ?? asset.dominancePercent,
      eventCount: asset.eventCount,
    })),
  };
}

function summarizeCoverage(coverage) {
  return (coverage || []).map((entry) => ({
    asset: entry.asset,
    timeframe: entry.timeframe,
    status: entry.completion_status || entry.completionStatus,
    score: entry.completion_score || entry.completionScore,
    oldestEventAt: entry.oldest_event_at || entry.oldestEventAt,
    newestEventAt: entry.newest_event_at || entry.newestEventAt,
    missingRanges: entry.missing_ranges || entry.missingRanges,
  }));
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
