# Energy Media Library V1.6 — LucidLink Classic archive

## Scope and safety

- Active filespace: av.dc-thomson mounted at /Volumes/av. Existing roots /Energy/Energy Voice and /Energy/EFWD are unchanged.
- Archive filespace: archivelucid.dc-thomson mounted at /Volumes/archivelucid. Only /Energy Voice and /EFWD are included. AWS, FROM AWS, TSHA, PSP, Twa Teams and hidden system/audit folders are not traversed for footage. WNE active storage remains counted; WNE media indexing is not expanded here.
- Both filespaces share one catalogue, but identity is filespace + Classic file ID. Same numeric IDs or filenames across filespaces never merge or overwrite. No automatic cross-filespace identity mapping, deletion, movement or original upload.
- Open file uses the verified link without reveal; Open folder adds reveal=true. A folder link does not grant access.
- Archive catalogue and thumbnails are visible to the same MAM users as active content; confirm all these users are authorised for archive metadata and previews **before upload**. MAM access does not inherit Lucid ACLs. Keep local exports out of GitHub, and retain private R2.
- Original upload date and archived-file creation date are different. Archive audit dates are displayed in File details, not used as original date/year-of-review until a date is manually confirmed. No inference from filesystem timestamps or filenames.

## 1. Deploy

1. Record previous deployment for rollback.
2. Cloudflare D1 > energy-mam-v1 > Console: execute migrations/005_archive_storage.sql (one additive CREATE TABLE IF NOT EXISTS; leaves active data untouched). Previous migrations through 004 must already be installed.
3. Overlay this full ZIP at the existing private GitHub repository root. Preserve deployed wrangler.toml, DB and R2 bindings and both secrets. Do not replace with wrangler.toml.example.
4. Commit/deploy. Hard refresh. Confirm search, projects, Storage & archive and the new Storage location filter. Archive will be empty until the import runs.
5. Rollback: redeploy the prior source; the new table is harmless and can be retained. If archive data has already been imported, older frontend versions do not separate it; avoid rollback after ingest unless the catalogue has been backed up or archive access is otherwise controlled.

## 2. Obtain archive crawl (local only)

Use the same LucidLink Classic crawl / Link Upgrader workflow that produced your original file-structure-report.csv, but target the archive filespace. Export its CSV to ~/Downloads/archive-file-structure-report.csv. Required CSV columns are exactly Type, Full Path, Link. Full Path is relative to the filespace root (leading slash), not /Volumes/archivelucid. Link must include the actual Classic ID and host archivelucid.dc-thomson. Folder reveal links ending ?reveal=true are supported and stripped for Open file. Never generate fake file IDs from filenames or inode numbers. The script ignores rows outside the two approved roots and rejects mismatched host or duplicate scoped IDs. A mixed/partial CSV may miss footage, so verify coverage.

From the extracted update root:

```sh
uv run --no-project --python 3.12 python scripts/lucid_thumbnail_indexer.py ~/Downloads/archive-file-structure-report.csv /Volumes/archivelucid --filespace archivelucid.dc-thomson --list-only
```

This reads CSV only (no decoding/upload). Check the candidate count. Start with 25 attempts on archived video to assess cache/bandwidth and performance:

```sh
uv run --no-project --python 3.12 --with imageio-ffmpeg python scripts/lucid_thumbnail_indexer.py ~/Downloads/archive-file-structure-report.csv /Volumes/archivelucid --filespace archivelucid.dc-thomson --limit 25
```

If you have an approved existing FFmpeg executable, use --ffmpeg /path/to/ffmpeg instead of --with imageio-ffmpeg. No admin required for the uv workflow. Archive thumbnails and state default to ~/Downloads/Energy_Archive_Thumbnails_v1 (separate from active). Only video MOV/MP4 longer than 15 seconds receives a JPEG; shorts/failures remain catalogue records. The process reads original footage through LucidLink, which can consume network traffic/cache. It does not read audio for transcription or upload originals. Avoid peak hours if throughput suffers. To finish, rerun the command without --limit 25; identical fingerprints skip decoding. Inaccessible files are recorded as failed; review before import. The manifest is local and includes earlier processed records.

## 3. Import to existing Worker

```sh
uv run --no-project --python 3.12 python scripts/import_manifest.py ~/Downloads/Energy_Archive_Thumbnails_v1 --dry-run
uv run --no-project --python 3.12 python scripts/import_manifest.py ~/Downloads/Energy_Archive_Thumbnails_v1 --url https://energy-mam-v1.callun-main.workers.dev
```

Confirm destination, type YES and enter existing IMPORT_TOKEN privately. Upload uses the same private R2 and D1; it sends only metadata / JPEGs. Start with the pilot manifest and check Archive filter, Open file, Open folder, size, durations and an existing active project. Then finish processing, rerun import. Identical previews are skipped and active IDs are unchanged.

## 4. Enrich archive metadata

```sh
uv run --no-project --python 3.12 python scripts/enrich_metadata.py ~/Downloads/archive-file-structure-report.csv --output ~/Downloads/archive-metadata-review.csv
uv run --no-project --python 3.12 python scripts/import_metadata.py ~/Downloads/archive-metadata-review.csv --dry-run
uv run --no-project --python 3.12 python scripts/import_metadata.py ~/Downloads/archive-metadata-review.csv --url https://energy-mam-v1.callun-main.workers.dev
```

Check the review CSV before import; preserve stable identity and exact source path. Existing active project-prefix curated rules are not automatically applied to archive paths, although generic folder-based inference works and matching tags appear together in directories. Correct company or person labels manually as needed. Import after catalogue records exist; verified rows protected.

## 5. Archive storage (separate)

```sh
uv run --no-project --python 3.12 python scripts/scan_archive_storage.py /Volumes/archivelucid --output ~/Downloads/archive-storage-snapshot.json
uv run --no-project --python 3.12 python scripts/scan_archive_storage.py /Volumes/archivelucid --output ~/Downloads/archive-storage-snapshot.json --url https://energy-mam-v1.callun-main.workers.dev --upload
```

Stat-only, all regular file types in the two approved archive roots, no media decoding. Second command reruns local scan and sends aggregate totals only. This is logical size, not billing or total archive account capacity. Partial/stale snapshots flagged; no quota assumed for archive. Active 4.5 TB allocation and archive-candidate conditions unchanged.

## 6. Optional archive audit import

Only with authorised access to completed archive audit logs. Dry-run first:

```sh
uv run --no-project --python 3.12 python scripts/import_audit_dates.py /Volumes/archivelucid/.lucid_audit --filespace archivelucid.dc-thomson
```

Then repeat with --url https://energy-mam-v1.callun-main.workers.dev --upload. No raw logs, employee identities, read events or file contents are sent. Archive creation events are not presumed to match original active creation dates.

## Testing and roadmap

Local Worker tests use SQLite and synthetic private R2 mock; Python tests check scope, identity, audit and stat-only inventory. Live Cloudflare and actual Mac archive mount not accessed; browser smoke test remains optional and not verified here. Initial 25-item pilot is the acceptance step. V1.7 AI enrichment pilot on approved established metadata/thumbnails, V2 weekday 09:30 active/archive automation, V3 deeper AI. No AI, scheduling or asset transfer performed in V1.6.
