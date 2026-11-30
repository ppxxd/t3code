CREATE TABLE IF NOT EXISTS awp_scope (
  scope_id CHAR(64) PRIMARY KEY,
  scope_json CLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS awp_event (
  event_id CHAR(64) PRIMARY KEY,
  scope_id CHAR(64) NOT NULL REFERENCES awp_scope(scope_id),
  schema_version INTEGER NOT NULL CHECK (schema_version = 1),
  entity_id VARCHAR NOT NULL,
  event_type VARCHAR(64) NOT NULL,
  revision BIGINT NOT NULL CHECK (revision > 0),
  observed_at TIMESTAMP WITH TIME ZONE NOT NULL,
  occurred_at TIMESTAMP WITH TIME ZONE,
  sensitivity VARCHAR(16) NOT NULL CHECK (sensitivity IN ('internal', 'sensitive')),
  payload_json CLOB NOT NULL,
  projection_order BIGINT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS awp_event_scope_time ON awp_event(scope_id, observed_at);
CREATE TABLE IF NOT EXISTS awp_review_artifact (
  artifact_id CHAR(64) PRIMARY KEY,
  scope_id CHAR(64) NOT NULL REFERENCES awp_scope(scope_id),
  schema_version INTEGER NOT NULL CHECK (schema_version = 1),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  sensitivity VARCHAR(16) NOT NULL CHECK (sensitivity IN ('internal', 'sensitive')),
  payload_json CLOB NOT NULL,
  projection_order BIGINT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS awp_review_scope_time ON awp_review_artifact(scope_id, created_at);
CREATE TABLE IF NOT EXISTS awp_observation_baseline (
  scope_id CHAR(64) NOT NULL REFERENCES awp_scope(scope_id),
  entity_id VARCHAR NOT NULL,
  event_type VARCHAR(64) NOT NULL,
  revision BIGINT NOT NULL CHECK (revision >= 0),
  state_json CLOB NOT NULL,
  PRIMARY KEY (scope_id, entity_id, event_type)
);

CREATE TABLE IF NOT EXISTS awp_daily_snapshot (
  scope_id CHAR(64) NOT NULL REFERENCES awp_scope(scope_id),
  snapshot_date DATE NOT NULL,
  observed_at TIMESTAMP WITH TIME ZONE NOT NULL,
  sensitivity VARCHAR(16) NOT NULL CHECK (sensitivity IN ('internal', 'sensitive')),
  payload_json CLOB NOT NULL,
  PRIMARY KEY (scope_id, snapshot_date)
);

CREATE TABLE IF NOT EXISTS awp_backfill (
  scope_id CHAR(64) NOT NULL REFERENCES awp_scope(scope_id),
  from_at TIMESTAMP WITH TIME ZONE NOT NULL,
  to_at TIMESTAMP WITH TIME ZONE NOT NULL,
  payload_json CLOB NOT NULL,
  PRIMARY KEY (scope_id, from_at, to_at)
);
