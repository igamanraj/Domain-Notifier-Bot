-- Upgrade an existing v1 watched_domains table to the v2 schema.
-- Run once against an existing D1 database:
--   npx wrangler d1 execute domain-notifier-db --remote --file=./migrations/0002_v2_features.sql

ALTER TABLE watched_domains ADD COLUMN paused INTEGER NOT NULL DEFAULT 0;
ALTER TABLE watched_domains ADD COLUMN registrar TEXT;
ALTER TABLE watched_domains ADD COLUMN registered_at TEXT;
ALTER TABLE watched_domains ADD COLUMN expires_at TEXT;
ALTER TABLE watched_domains ADD COLUMN rdap_status TEXT;
ALTER TABLE watched_domains ADD COLUMN last_checked_at TEXT;
ALTER TABLE watched_domains ADD COLUMN last_error TEXT;

CREATE INDEX IF NOT EXISTS idx_watched_domains_domain
ON watched_domains(domain);
