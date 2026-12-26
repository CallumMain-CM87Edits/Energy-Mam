# Energy MAM V1.1 — descriptive metadata and search

Update for the already running Energy MAM V1 Cloudflare Worker. No source video writes, thumbnail uploads, new cloud service, or changes to existing assets/R2 keys. The existing LucidLink Classic Open file / Open folder / Copy link buttons remain.

## 1. Before deploying

- Use the existing **private** GitHub repository, Worker `energy-mam-v1`, D1 database `energy-mam-v1` and R2 bucket.
- Keep the repository's live `wrangler.toml` unchanged. This download deliberately contains only `wrangler.toml.example` with a placeholder UUID, not a replacement live config.
- Keep the existing runtime secrets `BROWSER_PASSWORD` and `IMPORT_TOKEN`. No new secrets needed.
- Keep the review CSV, raw crawl, manifests and thumbnails local, outside GitHub. The project rules contain internal project metadata: keep the repository private and obtain the appropriate data-owner approval before uploading additional metadata. Do not use shared Basic auth for a broader team rollout. Catalogue/preview access is not governed by LucidLink ACLs.
- Record current deployment version (for rollback) and current asset/thumbnail counts. In D1 Console:

```sql
SELECT COUNT(*) AS assets, SUM(CASE WHEN thumbnail_key IS NOT NULL THEN 1 ELSE 0 END) AS thumbnails FROM assets;
```

## 2. Apply the database migration FIRST

In Cloudflare Dashboard, open D1 SQL database > `energy-mam-v1` > Console. Open `migrations/002_metadata.sql` locally, paste its content and execute it. It is one additive CREATE TABLE IF NOT EXISTS statement; safe to repeat. It does not modify the existing assets table, data or R2 objects.

Check:

```sql
SELECT COUNT(*) AS metadata_rows FROM asset_metadata;
```

Expected 0 on first run. Optional CLI equivalent from a checkout with existing config and authorised Wrangler login:

```sh
npx wrangler d1 execute energy-mam-v1 --remote --file=migrations/002_metadata.sql
```

For a new test database only, run original schema.sql first, then the migration. Do not create a new production database or run a destructive reset.

## 3. Update GitHub and deploy

Unzip this archive. Overlay its contents at the existing repository root. **Keep the live wrangler.toml** (the .example is reference-only). Do not delete original repository files. Commit the changes together to main after the migration succeeds. If using GitHub browser upload, ensure directories and file paths are preserved and hidden .gitignore is retained. Do not upload the separate review CSV or local scan data.

Cloudflare Git integration should trigger a deployment. Wait for success. Open the site and confirm existing media, previews, and buttons still work before uploading metadata. Search for an original filename. If /api/assets returns 500, verify the migration was applied to the bound D1 database; roll back the Worker deployment if needed. The additive table may remain after rollback.

## 4. Review the separate CSV (already generated)

The supplied `energy-mam-metadata-review.csv` includes every MP4/MOV entry in the supplied crawl, including short and failed records. Keep `asset_key` and `source_path` unchanged. Treat all fields as text if opening in a spreadsheet tool; retain UTF-8 CSV format and ISO dates YYYY-MM-DD. Multiple values are separated with semicolons. If editing:
- `display_name`: title visible in the gallery. Original filename remains visible.
- `companies`: organisation associations, not proof the organisation is visible. Correct as needed.
- `candidate_people`: unverified candidate inferred from named video track/title.
- `project_people`: unverified project-level names, not evidence of appearance in a particular clip.
- `people_filmed`: fill only after checking that person appears in this exact clip. Set `review_status` to `verified` when deliberately reviewing a row. Otherwise keep automatic or needs_review.
- `review_status`: verified rows are protected against later automatic updates, including after a rename. A later **verified** import may update them, so never mark an unreviewed export verified in bulk. To correct a protected row, review and submit that exact row as verified again.
- `source_path`: the original crawl path, used to prevent stale associations after file moves. On moved assets, refresh from an updated crawl and review before resubmitting protected rows.
- `evidence`: explains the origin of proposals. `keywords` are searchable but not shown as primary tags.
- `recording_date`: only filename-derived DJI dates in the first pass; not verified capture dates. Keep as text.
- `production_stage`: tags proven by an explicit proxy/obsolete folder or possible export filename; no files deleted.

Open CSV locally using the company's approved spreadsheet application. Do not enable formulas/macros. The generator prefixes formula-like cells with an apostrophe; the import script removes that protective prefix only for those patterns. Never alter IDs to match an unrelated clip.

## 5. Import metadata (no thumbnails or media)

On the Mac, open Terminal. Use the supplied ZIP's extracted directory. Example if both downloads are in Downloads:

```sh
cd ~/Downloads/energy-mam-v1.1
uv run --no-project --python 3.12 scripts/import_metadata.py ~/Downloads/energy-mam-metadata-review.csv --dry-run
```

This is offline and should report 5,745 records if the full CSV is unchanged. You can import a small first batch:

```sh
uv run --no-project --python 3.12 scripts/import_metadata.py ~/Downloads/energy-mam-metadata-review.csv --url https://energy-mam-v1.callun-main.workers.dev --limit 25
```

Type YES and enter the existing IMPORT_TOKEN when prompted. Input is hidden. Use the import token, not browser password. Then do the full run:

```sh
uv run --no-project --python 3.12 scripts/import_metadata.py ~/Downloads/energy-mam-metadata-review.csv --url https://energy-mam-v1.callun-main.workers.dev
```

If you prefer Python directly, replace the uv prefix with python3. Requests use a specific User-Agent; no third-party Python packages or admin access required. 25 rows per request; idempotent retries; no redirects or credential logging. Applied = inserted/changed. Skipped = already identical, unmatched ID/path or protected verified metadata. The script will stop on request errors, and rerunning the same CSV is safe. If a partial import already ran, the final applied count on a rerun is only newly changed rows.

Check D1 after import:

```sql
SELECT COUNT(*) AS enriched FROM asset_metadata m JOIN assets a ON a.asset_key=m.asset_key AND a.path=m.source_path;
SELECT COUNT(*) AS assets, SUM(CASE WHEN thumbnail_key IS NOT NULL THEN 1 ELSE 0 END) AS thumbnails FROM assets;
SELECT review_status,COUNT(*) FROM asset_metadata GROUP BY review_status;
```

5,745 enriched is expected **if** all original crawl IDs/paths still exist in your live catalogue. Original asset and thumbnail counts should not change due to this metadata import. A demo asset not in the crawl will not be enriched. Check skipped rows if expected count differs:
```sql
SELECT a.asset_key,a.path FROM assets a LEFT JOIN asset_metadata m ON a.asset_key=m.asset_key AND a.path=m.source_path WHERE m.asset_key IS NULL LIMIT 50;
```

## 6. Search and display

- Descriptive display titles; original filename and ID remain.
- Primary tag order: company, verified people, then clearly labelled unverified person context if available, project, content type. Broader subject labels are in the expandable metadata panel and search.
- Search multiple terms in any order across path, original filename, ID and enrichment fields, e.g. `BDO interview`, `DNV Aberdeen`, `Montrose Port Authority` or `DEEP Manufacturing Day 1`. Candidate names are searchable, but explicitly distinguished from verified people.
- Content-type filter; optional hide known proxies/obsolete clips. Status defaults to eligible videos (as in V1), select All indexed videos to see short or failed.
- Results fall back to original filename if there is no enrichment or the original source path has changed.
- All original buttons and access checks remain. LucidLink folder reveal still requires a compatible local client.

## 7. Regenerate on future crawls

```sh
uv run --no-project --python 3.12 scripts/enrich_metadata.py /path/to/file-structure-report.csv --output ~/Downloads/metadata-review-next.csv
```

Update config/project_rules.json as project names and confirmed mappings become known. Rules match the longest exact folder prefix, with company aliases represented by canonical labels and keywords available for search. No AI, no video file access, and no guesses about actual appearances. Review the new CSV before importing. Automatic rows cannot overwrite previously verified rows.

V1.1 deliberately uses one asset_metadata sidecar with semicolon-separated company and people fields rather than numerous relational joins/write operations. This is a transitional data representation for the pilot; fully normalized companies/people/project directories and batch editing UI are V1.2. No audit ingestion or scheduled job is added in this release. No extra service is required. Search scans catalogue metadata, so monitor D1 usage (especially as the catalogue grows). Camera-derived technical data and actual recording timestamps require a future local FFprobe pass. No claim of confirmed visual appearances is made from folder names alone.

## 8. Tests and rollback

Node 24 recommended for local SQLite test:
```sh
npm test
python3 -m unittest discover -s tests -p 'test_*.py'
```
Tests cover authentication, imports, thumbnails, searching, metadata idempotency, protected verification, changed paths and generator/importer validation. Tests use local SQLite and a mock R2; they are not live Cloudflare or actual LucidLink client tests. No account access or deployment performed. If needed roll back to previously working Worker deployment via Cloudflare, keeping existing database and R2 data. The additive sidecar does not affect V1.

Original first-time setup: docs/V1-SETUP-REFERENCE.md (historical V1 instructions, **not** the upgrade procedure).
