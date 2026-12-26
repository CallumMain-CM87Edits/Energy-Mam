-- Additive, repeatable; does not rewrite assets or touch R2.
-- A sidecar keyed by stable asset ID. source_path guards against stale
-- metadata after a LucidLink move/rename.
CREATE TABLE IF NOT EXISTS asset_metadata (
  asset_key TEXT PRIMARY KEY REFERENCES assets(asset_key) ON DELETE CASCADE,
  source_path TEXT NOT NULL,
  display_name TEXT NOT NULL,
  project TEXT NOT NULL DEFAULT '',
  series TEXT NOT NULL DEFAULT '',
  companies TEXT NOT NULL DEFAULT '',
  people_filmed TEXT NOT NULL DEFAULT '',
  candidate_people TEXT NOT NULL DEFAULT '',
  project_people TEXT NOT NULL DEFAULT '',
  videographer TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  content_type TEXT NOT NULL DEFAULT '',
  production_stage TEXT NOT NULL DEFAULT '',
  recording_date TEXT NOT NULL DEFAULT '',
  keywords TEXT NOT NULL DEFAULT '',
  review_status TEXT NOT NULL CHECK(review_status IN ('automatic','needs_review','verified')),
  evidence TEXT NOT NULL DEFAULT ''
);
