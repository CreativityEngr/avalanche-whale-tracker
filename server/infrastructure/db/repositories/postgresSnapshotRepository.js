const { randomUUID } = require("node:crypto");
const { withTransaction } = require("../postgresPool");

class PostgresSnapshotRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async publish(generation) {
    validateGeneration(generation);
    const generationId = generation.generationId || randomUUID();
    return withTransaction(this.pool, async (client) => {
      await client.query(
        "UPDATE snapshot_generations SET status='superseded' WHERE surface=$1 AND timeframe=$2 AND status='published'",
        [generation.surface, generation.timeframe],
      );
      await client.query(
        `INSERT INTO snapshot_generations (
           generation_id, surface, timeframe, status, source_cutoff,
           event_count, completeness_score, published_at, as_of, classifier_version,
           source_watermark, coverage_status, diagnostics
         ) VALUES ($1,$2,$3,'building',$4,$5,$6,NULL,$7,$8,$9,$10,$11)`,
        [generationId, generation.surface, generation.timeframe, generation.asOf,
          generation.eventCount || 0, generation.completenessScore, generation.asOf,
          generation.classifierVersion || "v1", generation.sourceWatermark || {},
          generation.coverageStatus || "unknown", generation.diagnostics || {}],
      );
      await writeSurface(client, generationId, generation);
      await client.query(
        "UPDATE snapshot_generations SET status='published', published_at=now() WHERE generation_id=$1",
        [generationId],
      );
      return { generationId, status: "published" };
    });
  }

  async getPublished(surface, timeframe) {
    const result = await this.pool.query(
      `SELECT * FROM snapshot_generations
       WHERE surface=$1 AND timeframe=$2 AND status='published'
       ORDER BY published_at DESC LIMIT 1`,
      [surface, timeframe],
    );
    return result.rows[0] || null;
  }
}

function validateGeneration(generation) {
  if (!generation?.surface || !generation?.timeframe || !generation?.asOf) {
    throw new TypeError("Snapshot generation requires surface, timeframe, and asOf");
  }
  if (!Number.isFinite(Number(generation.completenessScore))) {
    throw new TypeError("Snapshot generation requires a completeness score");
  }
}

async function writeSurface(client, generationId, generation) {
  if (generation.surface === "hero") {
    await client.query(
      `INSERT INTO hero_snapshots (
         generation_id,total_usd,event_count,metadata,raw_total_usd,
         weighted_total_usd,coverage_status,completeness_score
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [generationId, generation.totalUsd, generation.eventCount || 0, generation.metadata || {},
        generation.rawTotalUsd || generation.totalUsd, generation.weightedTotalUsd || generation.totalUsd,
        generation.coverageStatus || "unknown", generation.completenessScore],
    );
    for (const asset of generation.assets || []) {
      await client.query(
        `INSERT INTO hero_asset_snapshots
         (generation_id,asset_symbol,usd_value,dominance_percent,event_count)
         VALUES ($1,$2,$3,$4,$5)`,
        [generationId, asset.symbol, asset.usdValue, asset.dominancePercent, asset.eventCount || 0],
      );
      await client.query(
        `UPDATE hero_asset_snapshots SET raw_usd_value=$3,weighted_usd_value=$4
         WHERE generation_id=$1 AND asset_symbol=$2`,
        [generationId, asset.symbol, asset.rawUsdValue || asset.usdValue,
          asset.weightedUsdValue || asset.usdValue],
      );
    }
    return;
  }
  const table = generation.surface === "feed" ? "feed_snapshot_items"
    : generation.surface === "activity" ? "activity_snapshot_items"
      : generation.surface === "holders" || generation.surface === "native-whales"
        ? "holder_snapshot_items" : null;
  if (!table) throw new Error(`Unsupported snapshot surface: ${generation.surface}`);
  for (const [index, item] of (generation.items || []).entries()) {
    if (table === "feed_snapshot_items") {
      await client.query(
        `INSERT INTO feed_snapshot_items (generation_id,rank,event_id,intelligence_id,payload,score)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [generationId, index + 1, item.eventId, item.intelligenceId, item.payload, item.score || 0],
      );
    } else if (table === "activity_snapshot_items") {
      await client.query(
        `INSERT INTO activity_snapshot_items (generation_id,rank,event_id,payload,score)
         VALUES ($1,$2,$3,$4,$5)`,
        [generationId, index + 1, item.eventId, item.payload, item.score || 0],
      );
    } else {
      await client.query(
        `INSERT INTO holder_snapshot_items (
           generation_id,rank,address,entity_id,payload,kind,avax_holdings,wavax_holdings,
           usd_value,flow_7d_usd,flow_30d_usd,flow_1y_usd,last_active_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [generationId, index + 1, item.address, item.entityId || null, item.payload,
          item.kind || generation.surface, item.avaxHoldings || null, item.wavaxHoldings || null,
          item.usdValue || null, item.flow7dUsd || null, item.flow30dUsd || null,
          item.flow1yUsd || null, item.lastActiveAt || null],
      );
    }
  }
}

module.exports = { PostgresSnapshotRepository, validateGeneration };
