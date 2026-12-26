CREATE TABLE IF NOT EXISTS assets (
 asset_key TEXT PRIMARY KEY,
 filespace TEXT NOT NULL,
 file_id TEXT NOT NULL,
 path TEXT NOT NULL,
 filename TEXT NOT NULL,
 brand TEXT NOT NULL CHECK(brand IN ('Energy Voice','E-FWD')),
 direct_link TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('created','short','failed')),
 duration_seconds REAL,
 size_bytes INTEGER,
 modified_ns TEXT,
 checked_at TEXT NOT NULL,
 thumbnail_key TEXT,
 thumbnail_sha256 TEXT
);
CREATE INDEX IF NOT EXISTS assets_brand_status ON assets(brand,status,filename,asset_key);
CREATE INDEX IF NOT EXISTS assets_status ON assets(status,filename,asset_key);
