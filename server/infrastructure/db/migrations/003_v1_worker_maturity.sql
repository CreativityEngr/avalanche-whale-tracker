BEGIN;

CREATE TABLE IF NOT EXISTS worker_runs (
  run_id uuid PRIMARY KEY,
  job_id uuid,
  worker_role text NOT NULL,
  job_type text NOT NULL,
  status text NOT NULL,
  counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  diagnostics jsonb NOT NULL DEFAULT '{}'::jsonb,
  error_detail text,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE INDEX IF NOT EXISTS worker_runs_type_time_idx
  ON worker_runs (job_type, started_at DESC);

CREATE TABLE IF NOT EXISTS validation_runs (
  run_id uuid PRIMARY KEY,
  validation_type text NOT NULL,
  timeframe text,
  status text NOT NULL,
  checked_count integer NOT NULL DEFAULT 0,
  accepted_count integer NOT NULL DEFAULT 0,
  rejected_count integer NOT NULL DEFAULT 0,
  diagnostics jsonb NOT NULL DEFAULT '{}'::jsonb,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE TABLE IF NOT EXISTS validation_findings (
  finding_id bigserial PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES validation_runs(run_id) ON DELETE CASCADE,
  severity text NOT NULL,
  finding_type text NOT NULL,
  subject_key text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS validation_findings_run_idx
  ON validation_findings (run_id, severity);

CREATE TABLE IF NOT EXISTS coverage_assessments (
  assessment_id bigserial PRIMARY KEY,
  provider text NOT NULL,
  asset_symbol text NOT NULL,
  timeframe text NOT NULL,
  oldest_event_at timestamptz,
  newest_event_at timestamptz,
  expected_cutoff timestamptz NOT NULL,
  completion_score numeric(7, 4) NOT NULL DEFAULT 0,
  completion_status text NOT NULL,
  missing_gap interval,
  diagnostics jsonb NOT NULL DEFAULT '{}'::jsonb,
  assessed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS coverage_assessments_lookup_idx
  ON coverage_assessments (asset_symbol, timeframe, assessed_at DESC);

COMMIT;
