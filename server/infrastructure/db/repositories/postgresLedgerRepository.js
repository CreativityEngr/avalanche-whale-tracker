const { withTransaction } = require("../postgresPool");

class PostgresLedgerRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async writeCanonicalEvents(events, options = {}) {
    if (!Array.isArray(events) || !events.length) {
      return { inserted: 0, deduplicated: 0 };
    }
    return withTransaction(this.pool, async (client) => {
      let inserted = 0;
      for (const event of events) {
        const result = await client.query(
          `INSERT INTO ledger_events (
             event_id, chain_id, tx_hash, log_index, block_number, occurred_at,
             from_address, to_address, asset_type, asset_address, asset_symbol,
             raw_amount, decimal_amount, discovered_at, event_kind, transaction_index,
             block_hash, price_usd, usd_value, price_provider, price_observed_at,
             discovery_source, ingestion_metadata
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)
           ON CONFLICT (event_id) DO NOTHING`,
          [event.eventId, event.chainId, event.txHash, event.logIndex, event.blockNumber,
            event.occurredAt, event.fromAddress, event.toAddress, event.assetType,
            event.assetAddress, event.assetSymbol, event.rawAmount, event.decimalAmount,
            event.discoveredAt, event.eventKind || "transfer", event.transactionIndex || null,
            event.blockHash || null, event.priceUsd || null, event.usdValue || null,
            event.priceProvider || null, event.priceObservedAt || null,
            event.discoverySource || event.sourceProvider, event.ingestionMetadata || {}],
        );
        inserted += result.rowCount;
        await client.query(
          `INSERT INTO event_provenance (
             event_id, provider, provider_event_id, discovered_at, raw_checksum,
             provider_record_id_normalized, observed_at, payload_hash, metadata
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT (event_id, provider) DO UPDATE SET
             provider_event_id = COALESCE(EXCLUDED.provider_event_id, event_provenance.provider_event_id),
             discovered_at = GREATEST(event_provenance.discovered_at, EXCLUDED.discovered_at),
             raw_checksum = COALESCE(EXCLUDED.raw_checksum, event_provenance.raw_checksum),
             observed_at = COALESCE(EXCLUDED.observed_at, event_provenance.observed_at),
             payload_hash = COALESCE(EXCLUDED.payload_hash, event_provenance.payload_hash),
             metadata = event_provenance.metadata || EXCLUDED.metadata`,
          [event.eventId, event.sourceProvider, options.providerEventIds?.[event.eventId] || null,
            event.discoveredAt, options.checksums?.[event.eventId] || null,
            options.providerEventIds?.[event.eventId] || "", options.observedAt || event.discoveredAt,
            options.checksums?.[event.eventId] || null, options.provenanceMetadata?.[event.eventId] || {}],
        );
      }
      if (options.checkpoint) {
        const checkpoint = options.checkpoint;
        await client.query(
          `INSERT INTO sync_state (
             sync_key, provider, asset_symbol, cursor, last_synced_block,
             last_synced_at, completion_status, last_error, updated_at, chain_id,
             direction, target_cutoff, contiguous_block, contiguous_at,
             completion_percent, health_metadata
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now(),$9,$10,$11,$12,$13,$14,$15)
           ON CONFLICT (sync_key) DO UPDATE SET
             cursor=EXCLUDED.cursor, last_synced_block=EXCLUDED.last_synced_block,
             last_synced_at=EXCLUDED.last_synced_at,
             completion_status=EXCLUDED.completion_status, last_error=EXCLUDED.last_error,
             direction=EXCLUDED.direction, target_cutoff=EXCLUDED.target_cutoff,
             contiguous_block=EXCLUDED.contiguous_block, contiguous_at=EXCLUDED.contiguous_at,
             completion_percent=EXCLUDED.completion_percent,
             health_metadata=sync_state.health_metadata || EXCLUDED.health_metadata,
             updated_at=now()`,
          [checkpoint.syncKey, checkpoint.provider, checkpoint.assetSymbol || null,
            checkpoint.cursor || null, checkpoint.lastSyncedBlock || null,
            checkpoint.lastSyncedAt || null, checkpoint.status || "running",
            checkpoint.lastError || null, checkpoint.chainId || 43114,
            checkpoint.direction || "backward", checkpoint.targetCutoff || null,
            checkpoint.contiguousBlock || null, checkpoint.contiguousAt || null,
            checkpoint.completionPercent || 0, checkpoint.healthMetadata || {}],
        );
      }
      return { inserted, deduplicated: events.length - inserted };
    });
  }

  async writeEventIntelligence(records) {
    if (!Array.isArray(records) || !records.length) return { inserted: 0 };
    return withTransaction(this.pool, async (client) => {
      let inserted = 0;
      for (const record of records) {
        const result = await client.query(
          `INSERT INTO event_intelligence (
             event_id, context_id, classification, behavior, surface_policy,
             confidence_score, verification_status, source_authority,
             intelligence_level, reasoning, validation_status, rejection_reasons,
             classifier_version, tags, evidence, flow_quality, hero_eligible,
             hero_weight, feed_eligible, feed_score, activity_eligible, rejection_codes
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
           ON CONFLICT (event_id, context_id, classification) DO NOTHING`,
          [record.eventId, record.contextId, record.classification, record.behavior,
            record.surfacePolicy, record.confidenceScore, record.verificationStatus,
            record.sourceAuthority, record.intelligenceLevel, toJson(record.reasoning, []),
            record.validationStatus, toJson(record.rejectionReasons, []),
            record.classifierVersion || "v1", toJson(record.tags, []), toJson(record.evidence, {}),
            record.flowQuality || "unrated", record.heroEligible === true,
            record.heroWeight || 0, record.feedEligible === true, record.feedScore || 0,
            record.activityEligible === true, toJson(record.rejectionCodes, [])],
        );
        inserted += result.rowCount;
      }
      return { inserted, deduplicated: records.length - inserted };
    });
  }
}

function toJson(value, fallback) {
  return JSON.stringify(value ?? fallback);
}

module.exports = { PostgresLedgerRepository };
