const { LegacyIntelligenceAdapter } = require("../../compatibility/legacyIntelligenceAdapter");

const DEFAULT_TIMEFRAMES = Object.freeze(["24h", "7d", "30d"]);
const TIMEFRAME_HOURS = Object.freeze({ "24h": 24, "7d": 24 * 7, "30d": 24 * 30 });
const HERO_BUCKETS = Object.freeze(["AVAX", "USDT", "USDC"]);

class LedgerHeroShadowService {
  constructor({
    pool,
    maturity,
    legacyAdapter = new LegacyIntelligenceAdapter(),
    legacyTimeoutMs = 60000,
    classificationTimeoutMs = 15000,
  }) {
    this.pool = pool;
    this.maturity = maturity;
    this.legacyAdapter = legacyAdapter;
    this.legacyTimeoutMs = legacyTimeoutMs;
    this.classificationTimeoutMs = classificationTimeoutMs;
  }

  async runComparison({ timeframes = DEFAULT_TIMEFRAMES, generateSnapshots = true } = {}) {
    const selectedTimeframes = normalizeTimeframes(timeframes);
    const startedAt = Date.now();
    const generated = generateSnapshots
      ? await this.maturity.generateSnapshots({
          timeframes: selectedTimeframes,
          surfaces: ["hero"],
        })
      : { published: 0, skipped: true };

    const comparisons = [];
    for (const timeframe of selectedTimeframes) {
      const [ledger, legacy, classifications, coverage] = await Promise.all([
        this.readLedgerHero(timeframe),
        this.readLegacyHero(timeframe).catch((error) => ({
          ok: false,
          error: error.message,
          assets: fixedAssets(),
          totalUsd: 0,
        })),
        this.readClassificationBreakdown(timeframe),
        this.readCoverage(timeframe),
      ]);
      comparisons.push(buildComparison(timeframe, ledger, legacy, classifications, coverage));
    }

    return {
      success: true,
      source: "ledger-hero-shadow",
      generatedSnapshots: generated.published,
      generationSkipped: Boolean(generated.skipped),
      durationMs: Date.now() - startedAt,
      comparisons,
      migrationRecommendation: migrationRecommendation(comparisons),
      generatedAt: new Date().toISOString(),
    };
  }

  async readLedgerHero(timeframe) {
    const generation = await this.pool.query(
      `SELECT g.generation_id,g.published_at,g.as_of,g.event_count,g.coverage_status,
              g.completeness_score,g.diagnostics,
              h.total_usd,h.raw_total_usd,h.weighted_total_usd,h.metadata
       FROM snapshot_generations g
       JOIN hero_snapshots h ON h.generation_id=g.generation_id
       WHERE g.surface='hero' AND g.timeframe=$1 AND g.status='published'
       ORDER BY g.published_at DESC LIMIT 1`,
      [timeframe],
    );

    const row = generation.rows[0];
    if (!row) {
      return {
        ok: false,
        error: "no_ledger_hero_snapshot",
        assets: fixedAssets(),
        totalUsd: 0,
      };
    }

    const assets = await this.pool.query(
      `SELECT asset_symbol,usd_value,raw_usd_value,weighted_usd_value,
              dominance_percent,event_count
       FROM hero_asset_snapshots
       WHERE generation_id=$1
       ORDER BY CASE asset_symbol WHEN 'AVAX' THEN 1 WHEN 'USDT' THEN 2 WHEN 'USDC' THEN 3 ELSE 4 END`,
      [row.generation_id],
    );

    return {
      ok: true,
      source: "ledger",
      generationId: row.generation_id,
      publishedAt: row.published_at,
      asOf: row.as_of,
      eventCount: safeNumber(row.event_count),
      coverageStatus: row.coverage_status,
      completenessScore: safeNumber(row.completeness_score),
      totalUsd: safeNumber(row.total_usd),
      rawTotalUsd: safeNumber(row.raw_total_usd),
      weightedTotalUsd: safeNumber(row.weighted_total_usd),
      metadata: row.metadata || {},
      diagnostics: row.diagnostics || {},
      assets: fixedAssets(assets.rows.map((asset) => ({
        symbol: normalizeHeroBucket(asset.asset_symbol),
        usdValue: safeNumber(asset.usd_value),
        rawUsdValue: safeNumber(asset.raw_usd_value),
        weightedUsdValue: safeNumber(asset.weighted_usd_value),
        dominancePercent: safeNumber(asset.dominance_percent),
        eventCount: safeNumber(asset.event_count),
      }))),
    };
  }

  async readLegacyHero(timeframe) {
    const payload = await withTimeout(
      this.legacyAdapter.getIntelligence(timeframe, { perf: false }),
      this.legacyTimeoutMs,
      `Legacy Hero ${timeframe} timed out`,
    );
    return extractLegacyHero(payload);
  }

  async readClassificationBreakdown(timeframe) {
    const cutoff = timeframeCutoff(timeframe).toISOString();
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`SET LOCAL statement_timeout = '${Math.max(1000, this.classificationTimeoutMs)}ms'`);
      const result = await client.query(
        `SELECT i.classification,
                count(*)::int AS event_count,
                sum(CASE WHEN i.hero_eligible THEN 1 ELSE 0 END)::int AS hero_eligible_count,
                sum(e.usd_value::numeric)::float AS raw_usd_value,
                sum((e.usd_value::numeric) * COALESCE(i.hero_weight,0))::float AS weighted_usd_value
         FROM event_intelligence i
         JOIN ledger_events e ON e.event_id=i.event_id
         WHERE i.validation_status='accepted' AND e.occurred_at >= $1
         GROUP BY i.classification
         ORDER BY weighted_usd_value DESC NULLS LAST`,
        [cutoff],
      );
      await client.query("COMMIT");
      return result.rows.map((row) => ({
        classification: row.classification || "Unclassified",
        eventCount: safeNumber(row.event_count),
        heroEligibleCount: safeNumber(row.hero_eligible_count),
        rawUsdValue: roundUsd(row.raw_usd_value),
        weightedUsdValue: roundUsd(row.weighted_usd_value),
      }));
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      return [{
        classification: "breakdown_unavailable",
        eventCount: 0,
        heroEligibleCount: 0,
        rawUsdValue: 0,
        weightedUsdValue: 0,
        error: error.message,
      }];
    } finally {
      client.release();
    }
  }

  async readCoverage(timeframe) {
    const result = await this.pool.query(
      `SELECT DISTINCT ON (asset_symbol) asset_symbol,oldest_event_at,newest_event_at,
              expected_cutoff,completion_score,completion_status,missing_gap,diagnostics,assessed_at
       FROM coverage_assessments
       WHERE provider='combined' AND timeframe=$1
       ORDER BY asset_symbol,assessed_at DESC`,
      [timeframe],
    );
    return result.rows.map((row) => ({
      asset: row.asset_symbol,
      oldestEventAt: row.oldest_event_at,
      newestEventAt: row.newest_event_at,
      expectedCutoff: row.expected_cutoff,
      completionScore: safeNumber(row.completion_score),
      completionStatus: row.completion_status,
      missingGap: row.missing_gap,
      diagnostics: row.diagnostics || {},
      assessedAt: row.assessed_at,
    }));
  }
}

function extractLegacyHero(payload) {
  const hero = payload?.heroMovementSummary
    || payload?.movementSummary
    || payload?.hero
    || payload?.summary?.hero
    || payload?.marketPulse?.heroMovementSummary
    || {};
  const composition = hero.assets
    || hero.assetComposition
    || hero.composition
    || payload?.heroAssetComposition
    || payload?.assetComposition
    || [];
  const assets = fixedAssets(normalizeAssetCollection(composition));
  const totalUsd = safeNumber(
    hero.totalUsd
      ?? hero.totalMovementUsd
      ?? hero.totalMovedUsd
      ?? hero.usdValue
      ?? hero.valueUsd
      ?? payload?.heroTotalUsd
      ?? payload?.totalUsd
      ?? sumAssets(assets),
  );

  return {
    ok: true,
    source: payload?.source || "legacy",
    totalUsd,
    assets: assets.map((asset) => ({
      ...asset,
      dominancePercent: totalUsd ? (asset.usdValue / totalUsd) * 100 : 0,
    })),
    payloadKeys: Object.keys(payload || {}).slice(0, 30),
    updatedAt: payload?.updatedAt || payload?.generatedAt || null,
  };
}

function normalizeAssetCollection(value) {
  const entries = Array.isArray(value) ? value : Object.entries(value || {}).map(([symbol, details]) => ({
    symbol,
    ...(typeof details === "object" ? details : { usdValue: details }),
  }));
  return entries.map((entry) => ({
    symbol: normalizeHeroBucket(entry.symbol || entry.asset || entry.assetSymbol),
    usdValue: safeNumber(entry.usdValue ?? entry.valueUsd ?? entry.totalUsd ?? entry.weightedUsdValue),
    rawUsdValue: safeNumber(entry.rawUsdValue ?? entry.rawTotalUsd ?? entry.usdValue ?? entry.valueUsd),
    weightedUsdValue: safeNumber(entry.weightedUsdValue ?? entry.usdValue ?? entry.valueUsd),
    dominancePercent: safeNumber(entry.dominancePercent ?? entry.percent),
    eventCount: safeNumber(entry.eventCount ?? entry.count),
  })).filter((entry) => entry.symbol);
}

function buildComparison(timeframe, ledger, legacy, classifications, coverage) {
  const ledgerAssets = indexAssets(ledger.assets);
  const legacyAssets = indexAssets(legacy.assets);
  const assetDeltas = HERO_BUCKETS.map((symbol) => {
    const ledgerValue = safeNumber(ledgerAssets.get(symbol)?.usdValue);
    const legacyValue = safeNumber(legacyAssets.get(symbol)?.usdValue);
    return {
      symbol,
      ledgerUsd: roundUsd(ledgerValue),
      legacyUsd: roundUsd(legacyValue),
      deltaUsd: roundUsd(ledgerValue - legacyValue),
      deltaPercent: legacyValue ? ((ledgerValue - legacyValue) / legacyValue) * 100 : null,
    };
  });

  return {
    timeframe,
    ledger,
    legacy,
    deltas: {
      totalUsd: roundUsd(safeNumber(ledger.totalUsd) - safeNumber(legacy.totalUsd)),
      totalPercent: legacy.totalUsd ? ((safeNumber(ledger.totalUsd) - safeNumber(legacy.totalUsd)) / safeNumber(legacy.totalUsd)) * 100 : null,
      assets: assetDeltas,
    },
    classifications,
    coverage,
    verdict: comparisonVerdict(ledger, legacy, coverage),
  };
}

function comparisonVerdict(ledger, legacy, coverage) {
  const completeAssets = coverage.filter((item) => item.completionStatus === "complete").length;
  const notes = [];
  if (!ledger.ok) notes.push(ledger.error || "ledger_snapshot_missing");
  if (!legacy.ok) notes.push(legacy.error || "legacy_unavailable");
  if (completeAssets < 5) notes.push("ledger_coverage_not_complete");
  if (safeNumber(ledger.totalUsd) <= 0) notes.push("ledger_total_empty");
  return {
    ledgerReady: ledger.ok && completeAssets >= 5 && safeNumber(ledger.totalUsd) > 0,
    notes,
  };
}

function migrationRecommendation(comparisons) {
  const ready = comparisons.every((comparison) => comparison.verdict.ledgerReady);
  return {
    ready,
    recommendation: ready
      ? "Ledger Hero is eligible for continued shadow validation, not automatic production migration."
      : "Keep production Hero on LegacyIntelligenceAdapter while ledger coverage and shadow output mature.",
    requiredBeforeMigration: [
      "Repeated shadow comparisons remain stable.",
      "Coverage is complete across tracked assets and timeframes.",
      "Material legacy-vs-ledger differences are explained.",
      "Manual QA approves the public Hero composition.",
    ],
  };
}

function fixedAssets(values = []) {
  const map = indexAssets(values);
  return HERO_BUCKETS.map((symbol) => ({
    symbol,
    usdValue: roundUsd(map.get(symbol)?.usdValue),
    rawUsdValue: roundUsd(map.get(symbol)?.rawUsdValue),
    weightedUsdValue: roundUsd(map.get(symbol)?.weightedUsdValue),
    dominancePercent: safeNumber(map.get(symbol)?.dominancePercent),
    eventCount: safeNumber(map.get(symbol)?.eventCount),
  }));
}

function indexAssets(values = []) {
  const map = new Map();
  for (const value of values) {
    const symbol = normalizeHeroBucket(value.symbol);
    if (!symbol) continue;
    const current = map.get(symbol) || {
      symbol,
      usdValue: 0,
      rawUsdValue: 0,
      weightedUsdValue: 0,
      dominancePercent: 0,
      eventCount: 0,
    };
    current.usdValue += safeNumber(value.usdValue);
    current.rawUsdValue += safeNumber(value.rawUsdValue);
    current.weightedUsdValue += safeNumber(value.weightedUsdValue);
    current.dominancePercent += safeNumber(value.dominancePercent);
    current.eventCount += safeNumber(value.eventCount);
    map.set(symbol, current);
  }
  return map;
}

function normalizeHeroBucket(symbol) {
  const value = String(symbol || "").trim().toUpperCase();
  if (value === "AVAX" || value === "WAVAX") return "AVAX";
  if (value === "USDC" || value === "USDC.E") return "USDC";
  if (value === "USDT") return "USDT";
  return null;
}

function timeframeCutoff(timeframe, now = Date.now()) {
  return new Date(now - (TIMEFRAME_HOURS[timeframe] || TIMEFRAME_HOURS["24h"]) * 3600000);
}

function sumAssets(assets) {
  return assets.reduce((sum, asset) => sum + safeNumber(asset.usdValue), 0);
}

function safeNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function roundUsd(value) {
  return Math.round(safeNumber(value) * 100) / 100;
}

function normalizeTimeframes(timeframes) {
  const selected = timeframes
    .map((timeframe) => String(timeframe).toLowerCase())
    .filter((timeframe) => TIMEFRAME_HOURS[timeframe]);
  return selected.length ? [...new Set(selected)] : DEFAULT_TIMEFRAMES;
}

function withTimeout(promise, timeoutMs, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

module.exports = { LedgerHeroShadowService, extractLegacyHero };
