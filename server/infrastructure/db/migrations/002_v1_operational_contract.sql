BEGIN;

ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS name text;
ALTER TABLE schema_migrations ADD COLUMN IF NOT EXISTS checksum text;

ALTER TABLE ledger_events
  ADD COLUMN IF NOT EXISTS event_kind text NOT NULL DEFAULT 'transfer',
  ADD COLUMN IF NOT EXISTS transaction_index integer,
  ADD COLUMN IF NOT EXISTS block_hash text,
  ADD COLUMN IF NOT EXISTS price_usd numeric(38, 12),
  ADD COLUMN IF NOT EXISTS usd_value numeric(38, 8),
  ADD COLUMN IF NOT EXISTS price_provider text,
  ADD COLUMN IF NOT EXISTS price_observed_at timestamptz,
  ADD COLUMN IF NOT EXISTS discovery_source text,
  ADD COLUMN IF NOT EXISTS ingestion_metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS ledger_events_block_time_idx ON ledger_events (block_number DESC, occurred_at DESC);
CREATE INDEX IF NOT EXISTS ledger_events_tx_hash_idx ON ledger_events (tx_hash);

ALTER TABLE event_provenance
  ADD COLUMN IF NOT EXISTS provider_record_id_normalized text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS observed_at timestamptz,
  ADD COLUMN IF NOT EXISTS payload_hash text,
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE UNIQUE INDEX IF NOT EXISTS event_provenance_record_idx
  ON event_provenance (event_id, provider, provider_record_id_normalized);

ALTER TABLE sync_state
  ADD COLUMN IF NOT EXISTS chain_id integer NOT NULL DEFAULT 43114,
  ADD COLUMN IF NOT EXISTS direction text NOT NULL DEFAULT 'backward',
  ADD COLUMN IF NOT EXISTS target_cutoff timestamptz,
  ADD COLUMN IF NOT EXISTS contiguous_block bigint,
  ADD COLUMN IF NOT EXISTS contiguous_at timestamptz,
  ADD COLUMN IF NOT EXISTS completion_percent numeric(7, 4) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS health_metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE sync_ranges
  ADD COLUMN IF NOT EXISTS start_time timestamptz,
  ADD COLUMN IF NOT EXISTS end_time timestamptz,
  ADD COLUMN IF NOT EXISTS events_written integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_error text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE dead_letter_events
  ADD COLUMN IF NOT EXISTS retry_at timestamptz,
  ADD COLUMN IF NOT EXISTS resolution_status text NOT NULL DEFAULT 'pending';

ALTER TABLE entities
  ADD COLUMN IF NOT EXISTS is_exchange boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_infrastructure boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS verification_level text;

ALTER TABLE entity_addresses
  ADD COLUMN IF NOT EXISTS is_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS valid_from timestamptz,
  ADD COLUMN IF NOT EXISTS valid_to timestamptz,
  ADD COLUMN IF NOT EXISTS last_checked_at timestamptz;

ALTER TABLE address_contract_status
  ADD COLUMN IF NOT EXISTS is_infrastructure boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS verification_status text NOT NULL DEFAULT 'observed',
  ADD COLUMN IF NOT EXISTS expires_at timestamptz;

ALTER TABLE address_balance_snapshots
  ADD COLUMN IF NOT EXISTS raw_balance numeric(78, 0),
  ADD COLUMN IF NOT EXISTS decimals integer,
  ADD COLUMN IF NOT EXISTS whale_qualified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS whale_tier text;

ALTER TABLE event_context_versions
  ADD COLUMN IF NOT EXISTS from_entity_type text,
  ADD COLUMN IF NOT EXISTS to_entity_type text,
  ADD COLUMN IF NOT EXISTS from_contract_status text,
  ADD COLUMN IF NOT EXISTS to_contract_status text,
  ADD COLUMN IF NOT EXISTS from_whale_qualified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS to_whale_qualified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS evidence jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE event_intelligence
  ADD COLUMN IF NOT EXISTS classifier_version text NOT NULL DEFAULT 'v1',
  ADD COLUMN IF NOT EXISTS tags jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS flow_quality text NOT NULL DEFAULT 'unrated',
  ADD COLUMN IF NOT EXISTS hero_eligible boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS hero_weight numeric(8, 6) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS feed_eligible boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS feed_score numeric(12, 6) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS activity_eligible boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS rejection_codes jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE INDEX IF NOT EXISTS event_intelligence_hero_idx
  ON event_intelligence (hero_eligible, classified_at DESC);
CREATE INDEX IF NOT EXISTS event_intelligence_feed_idx
  ON event_intelligence (feed_eligible, feed_score DESC, classified_at DESC);

ALTER TABLE snapshot_generations
  ADD COLUMN IF NOT EXISTS as_of timestamptz,
  ADD COLUMN IF NOT EXISTS classifier_version text NOT NULL DEFAULT 'v1',
  ADD COLUMN IF NOT EXISTS source_watermark jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS coverage_status text NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS diagnostics jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

UPDATE snapshot_generations SET as_of = source_cutoff WHERE as_of IS NULL;

ALTER TABLE hero_snapshots
  ADD COLUMN IF NOT EXISTS raw_total_usd numeric(38, 8),
  ADD COLUMN IF NOT EXISTS weighted_total_usd numeric(38, 8),
  ADD COLUMN IF NOT EXISTS coverage_status text NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS completeness_score numeric(7, 4) NOT NULL DEFAULT 0;

UPDATE hero_snapshots
SET raw_total_usd = COALESCE(raw_total_usd, total_usd),
    weighted_total_usd = COALESCE(weighted_total_usd, total_usd);

ALTER TABLE hero_asset_snapshots
  ADD COLUMN IF NOT EXISTS raw_usd_value numeric(38, 8),
  ADD COLUMN IF NOT EXISTS weighted_usd_value numeric(38, 8);

UPDATE hero_asset_snapshots
SET raw_usd_value = COALESCE(raw_usd_value, usd_value),
    weighted_usd_value = COALESCE(weighted_usd_value, usd_value);

ALTER TABLE feed_snapshot_items ADD COLUMN IF NOT EXISTS score numeric(12, 6) NOT NULL DEFAULT 0;
ALTER TABLE activity_snapshot_items ADD COLUMN IF NOT EXISTS score numeric(12, 6) NOT NULL DEFAULT 0;

ALTER TABLE holder_snapshot_items
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'top-holders',
  ADD COLUMN IF NOT EXISTS avax_holdings numeric(38, 18),
  ADD COLUMN IF NOT EXISTS wavax_holdings numeric(38, 18),
  ADD COLUMN IF NOT EXISTS usd_value numeric(38, 8),
  ADD COLUMN IF NOT EXISTS flow_7d_usd numeric(38, 8),
  ADD COLUMN IF NOT EXISTS flow_30d_usd numeric(38, 8),
  ADD COLUMN IF NOT EXISTS flow_1y_usd numeric(38, 8),
  ADD COLUMN IF NOT EXISTS last_active_at timestamptz;

ALTER TABLE price_snapshots
  ADD COLUMN IF NOT EXISTS valid_until timestamptz,
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE worker_jobs
  ADD COLUMN IF NOT EXISTS run_at timestamptz,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz,
  ADD COLUMN IF NOT EXISTS idempotency_key text;

CREATE UNIQUE INDEX IF NOT EXISTS worker_jobs_idempotency_idx
  ON worker_jobs (idempotency_key) WHERE idempotency_key IS NOT NULL;

COMMIT;
