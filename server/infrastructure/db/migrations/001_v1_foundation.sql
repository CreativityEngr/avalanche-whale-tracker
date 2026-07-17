BEGIN;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ledger_events (
  event_id text PRIMARY KEY,
  chain_id integer NOT NULL,
  tx_hash text NOT NULL,
  log_index integer,
  block_number bigint NOT NULL,
  occurred_at timestamptz NOT NULL,
  from_address text NOT NULL,
  to_address text NOT NULL,
  asset_type text NOT NULL CHECK (asset_type IN ('native', 'erc20')),
  asset_address text,
  asset_symbol text NOT NULL,
  raw_amount numeric(78, 0) NOT NULL,
  decimal_amount numeric(78, 18) NOT NULL,
  discovered_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (chain_id, tx_hash, log_index, asset_type)
);

CREATE INDEX IF NOT EXISTS ledger_events_occurred_idx ON ledger_events (occurred_at DESC);
CREATE INDEX IF NOT EXISTS ledger_events_asset_time_idx ON ledger_events (asset_symbol, occurred_at DESC);
CREATE INDEX IF NOT EXISTS ledger_events_from_time_idx ON ledger_events (from_address, occurred_at DESC);
CREATE INDEX IF NOT EXISTS ledger_events_to_time_idx ON ledger_events (to_address, occurred_at DESC);

CREATE TABLE IF NOT EXISTS event_provenance (
  event_id text NOT NULL REFERENCES ledger_events(event_id) ON DELETE CASCADE,
  provider text NOT NULL,
  provider_event_id text,
  discovered_at timestamptz NOT NULL DEFAULT now(),
  raw_checksum text,
  PRIMARY KEY (event_id, provider)
);

CREATE TABLE IF NOT EXISTS sync_state (
  sync_key text PRIMARY KEY,
  provider text NOT NULL,
  asset_symbol text,
  cursor jsonb,
  last_synced_block bigint,
  last_synced_at timestamptz,
  completion_status text NOT NULL DEFAULT 'pending',
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sync_ranges (
  range_id bigserial PRIMARY KEY,
  sync_key text NOT NULL REFERENCES sync_state(sync_key) ON DELETE CASCADE,
  start_block bigint NOT NULL,
  end_block bigint NOT NULL,
  status text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  completed_at timestamptz,
  UNIQUE (sync_key, start_block, end_block)
);

CREATE TABLE IF NOT EXISTS dead_letter_events (
  dead_letter_id bigserial PRIMARY KEY,
  provider text NOT NULL,
  provider_event_id text,
  payload jsonb NOT NULL,
  error_code text NOT NULL,
  error_detail text,
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);

CREATE TABLE IF NOT EXISTS entities (
  entity_id bigserial PRIMARY KEY,
  canonical_name text NOT NULL,
  entity_type text NOT NULL,
  verification_status text NOT NULL,
  intelligence_level text NOT NULL CHECK (intelligence_level IN ('verified', 'trusted', 'observed')),
  confidence_score numeric(5, 4) NOT NULL CHECK (confidence_score BETWEEN 0 AND 1),
  source_authority text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS entity_addresses (
  address text PRIMARY KEY,
  entity_id bigint NOT NULL REFERENCES entities(entity_id) ON DELETE CASCADE,
  label text,
  label_source text NOT NULL,
  verified_at timestamptz,
  confidence_score numeric(5, 4) NOT NULL CHECK (confidence_score BETWEEN 0 AND 1),
  inference_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS entity_addresses_entity_idx ON entity_addresses (entity_id);

CREATE TABLE IF NOT EXISTS address_contract_status (
  address text PRIMARY KEY,
  is_contract boolean NOT NULL,
  contract_type text,
  checked_at timestamptz NOT NULL,
  provider text NOT NULL,
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS address_balance_snapshots (
  snapshot_id bigserial PRIMARY KEY,
  address text NOT NULL,
  asset_symbol text NOT NULL,
  asset_address text,
  balance numeric(78, 18) NOT NULL,
  usd_value numeric(30, 8),
  block_number bigint,
  observed_at timestamptz NOT NULL,
  provider text NOT NULL,
  UNIQUE (address, asset_symbol, observed_at)
);

CREATE INDEX IF NOT EXISTS address_balances_lookup_idx
  ON address_balance_snapshots (address, asset_symbol, observed_at DESC);

CREATE TABLE IF NOT EXISTS event_context_versions (
  context_id bigserial PRIMARY KEY,
  event_id text NOT NULL REFERENCES ledger_events(event_id) ON DELETE CASCADE,
  version integer NOT NULL,
  from_entity_id bigint REFERENCES entities(entity_id),
  to_entity_id bigint REFERENCES entities(entity_id),
  from_balance_snapshot_id bigint REFERENCES address_balance_snapshots(snapshot_id),
  to_balance_snapshot_id bigint REFERENCES address_balance_snapshots(snapshot_id),
  context jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, version)
);

CREATE TABLE IF NOT EXISTS event_intelligence (
  intelligence_id bigserial PRIMARY KEY,
  event_id text NOT NULL REFERENCES ledger_events(event_id) ON DELETE CASCADE,
  context_id bigint NOT NULL REFERENCES event_context_versions(context_id),
  classification text NOT NULL,
  behavior text NOT NULL,
  surface_policy text NOT NULL,
  confidence_score numeric(5, 4) NOT NULL CHECK (confidence_score BETWEEN 0 AND 1),
  verification_status text NOT NULL,
  source_authority text NOT NULL,
  intelligence_level text NOT NULL CHECK (intelligence_level IN ('verified', 'trusted', 'observed')),
  reasoning jsonb NOT NULL DEFAULT '[]'::jsonb,
  validation_status text NOT NULL,
  rejection_reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
  classified_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (event_id, context_id, classification)
);

CREATE INDEX IF NOT EXISTS event_intelligence_surface_idx
  ON event_intelligence (surface_policy, validation_status, classified_at DESC);

CREATE TABLE IF NOT EXISTS snapshot_generations (
  generation_id uuid PRIMARY KEY,
  surface text NOT NULL,
  timeframe text NOT NULL,
  status text NOT NULL,
  source_cutoff timestamptz NOT NULL,
  event_count integer NOT NULL DEFAULT 0,
  completeness_score numeric(5, 4) NOT NULL DEFAULT 0,
  started_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  failure_detail text
);

CREATE UNIQUE INDEX IF NOT EXISTS snapshot_published_generation_idx
  ON snapshot_generations (surface, timeframe)
  WHERE status = 'published';

CREATE TABLE IF NOT EXISTS hero_snapshots (
  generation_id uuid PRIMARY KEY REFERENCES snapshot_generations(generation_id) ON DELETE CASCADE,
  total_usd numeric(30, 8) NOT NULL,
  event_count integer NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS hero_asset_snapshots (
  generation_id uuid NOT NULL REFERENCES snapshot_generations(generation_id) ON DELETE CASCADE,
  asset_symbol text NOT NULL,
  usd_value numeric(30, 8) NOT NULL,
  dominance_percent numeric(7, 4) NOT NULL,
  event_count integer NOT NULL,
  PRIMARY KEY (generation_id, asset_symbol)
);

CREATE TABLE IF NOT EXISTS feed_snapshot_items (
  generation_id uuid NOT NULL REFERENCES snapshot_generations(generation_id) ON DELETE CASCADE,
  rank integer NOT NULL,
  event_id text NOT NULL REFERENCES ledger_events(event_id),
  intelligence_id bigint NOT NULL REFERENCES event_intelligence(intelligence_id),
  payload jsonb NOT NULL,
  PRIMARY KEY (generation_id, rank),
  UNIQUE (generation_id, event_id)
);

CREATE TABLE IF NOT EXISTS activity_snapshot_items (
  generation_id uuid NOT NULL REFERENCES snapshot_generations(generation_id) ON DELETE CASCADE,
  rank integer NOT NULL,
  event_id text NOT NULL REFERENCES ledger_events(event_id),
  payload jsonb NOT NULL,
  PRIMARY KEY (generation_id, rank),
  UNIQUE (generation_id, event_id)
);

CREATE TABLE IF NOT EXISTS holder_snapshot_items (
  generation_id uuid NOT NULL REFERENCES snapshot_generations(generation_id) ON DELETE CASCADE,
  rank integer NOT NULL,
  address text NOT NULL,
  entity_id bigint REFERENCES entities(entity_id),
  payload jsonb NOT NULL,
  PRIMARY KEY (generation_id, rank),
  UNIQUE (generation_id, address)
);

CREATE TABLE IF NOT EXISTS price_snapshots (
  price_snapshot_id bigserial PRIMARY KEY,
  asset_symbol text NOT NULL,
  price_usd numeric(30, 12) NOT NULL,
  change_24h_percent numeric(12, 6),
  provider text NOT NULL,
  observed_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS price_snapshots_asset_time_idx
  ON price_snapshots (asset_symbol, observed_at DESC);

CREATE TABLE IF NOT EXISTS worker_jobs (
  job_id uuid PRIMARY KEY,
  job_type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL,
  priority integer NOT NULL DEFAULT 100,
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  locked_by text,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS worker_jobs_claim_idx
  ON worker_jobs (status, priority, available_at);

CREATE TABLE IF NOT EXISTS worker_leases (
  lease_key text PRIMARY KEY,
  owner_id text NOT NULL,
  acquired_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  heartbeat_at timestamptz NOT NULL
);

INSERT INTO schema_migrations (version)
VALUES ('001_v1_foundation')
ON CONFLICT (version) DO NOTHING;

COMMIT;
