# Energy MAM V1.3 — storage, archive review and production information

This release builds the foundation for V2 automation without scheduling a job or collecting personal audit activity. It includes V1.2.1 tag removal and the existing catalogue/thumbnails. WNE is included in the storage and manual archive-review scope, but its video records have not yet been imported into the MAM.

## 1. Apply migration before deployment
Use the existing private repository, Worker and D1 database. Record the current deployment version, then use D1 > energy-mam-v1 > Console to run the SQL in migrations/003_storage_provenance.sql. All three CREATE TABLE IF NOT EXISTS statements are additive and repeatable; they do not rewrite the previous assets or asset_metadata table. If the console requires it, execute the three statements separately. Check:
```sql
SELECT name FROM sqlite_master WHERE type='table' AND name IN ('asset_provenance','storage_snapshot','archive_review');
```
Expected three rows.

## 2. Deploy
Overlay the archive at the existing repository root, retaining your actual wrangler.toml, secrets and private configuration. In GitHub replace src/worker.js, **add src/storage.js**, replace public/index.html, public/app.js, public/style.css, and include the new scripts/docs/tests/migration if maintaining the whole repo. Do not overwrite live wrangler.toml with wrangler.toml.example. Commit to main and allow Cloudflare to deploy. Hard refresh. The storage tab will show a measured total only after a real scan. No old thumbnail or metadata reupload is needed. The old V1.2.1 deployment can be restored without undoing the added tables.

## 3. Scan the full mounted Energy directory
Run on the Mac logged into LucidLink Classic with authorised read access to **all** of /Energy, not only the individual brand folders. Find the Energy folder in Finder and drag it into Terminal after the command, or set ENERGY_ROOT to its actual absolute path. Do not use a guessed mount path or a local copied folder. The scan uses directory iteration and file stat sizes without reading contents; symlinks are skipped to avoid crossing boundaries, errors are reported. An accounts' restricted view may be incomplete without observable errors. Confirm full authorised Energy access.

```sh
cd ~/Downloads/energy-mam-v1.3
ENERGY_ROOT="/replace/with/actual/mounted/Energy"
uv run --no-project --python 3.12 python scripts/scan_storage.py "$ENERGY_ROOT" --output ~/Downloads/energy-storage-snapshot.json
```
Check summary. Then scan and upload:
```sh
uv run --no-project --python 3.12 python scripts/scan_storage.py "$ENERGY_ROOT" --output ~/Downloads/energy-storage-snapshot.json --url https://energy-mam-v1.callun-main.workers.dev --upload
```
Type YES and enter existing import token. The second command rescans to ensure a fresh snapshot. Keep JSON local and outside GitHub. It contains aggregate group sizes, counts, logical file sizes and latest filesystem mtime only, no raw audit logs or file contents. Snapshot totals are measured logical file bytes (not necessarily identical to the LucidLink billed/quota/storage figure; no authoritative quota reading). Complete Energy scope includes Production, WNE, Energy Voice, E-FWD and other Energy subfolders. Known symlinks, special files or read errors mark the snapshot incomplete; older than 48 h is stale. Any account-level restricted access invisible to the scanner must be resolved by confirming full scope separately.

## 4. Storage & archive
Energy allocation 4.50 decimal TB; 3.60 TB target. Dashboard shows full logical usage, indexed size separately, top-level group breakdown and project review. Other department 4.50 TB and third segment 1 TB are business allocations, not enforced quotas or measured use. WNE project groups are reviewable; non-brand folders count toward storage but are classified storage-only. Groups are disjoint buckets of files (no double-counting a parent and child). File size from CSV was not available for all file types, so no total asserted until this scan.

For each reviewable project, Edit to set lifecycle and dates. Project review is manual, as there is no audit ingestion yet. Only mark Completed if editorial/client work is finished, and review supporting files and retention restrictions. Enter last confirmed upload and meaningful read dates **only if evidenced**, coverage start and source note; use the confirmed-no-access checkbox only when actual coverage verifies no reads. No project is promoted on unknown history. Complete/fresh scan, completed status, completion/mtime/last upload/last meaningful read or verified no read, plus sufficient coverage must meet 90 days for review candidate and 180 days for priority. Candidate is not permission to move/delete. Approvals/archive/cold lifecycle values are recorded decisions, not automated transfers. A project still used by an edit or under a hold must remain active. Only authorised admins should review the list.

## 5. Production info
Each existing asset has Production info. Enter confirmed Filmed by, Date filmed, Uploaded by and Date added to LucidLink; import token required. Do not copy inferred videographer or file mtime into confirmed fields without checking. These fields are manually entered (not audit-derived yet) and independent of general metadata. Original file, thumbnail and prior tags stay unchanged. Names and dates are searchable. No detailed employee activity histories are exposed. A stale provenance record after move/rename is hidden; stable-ID reconciliation belongs in V2. Store only necessary work attribution with DCT approval and appropriate access.

## 6. Automation is next
See docs/V2-AUTOMATION-PLAN.md for setup, prerequisites and phases. **No launch agent, scheduled job, audit collection or archive transfer has been installed by this package.** Stock management is parked. WNE's 962 MOV/MP4 candidates from prior file crawl are not indexed yet; V2 will need catalogue schema/scope update and a baseline WNE scan.

## Tests and limitations
Run npm test with Node 24 plus python3 -m unittest discover -s tests -p 'test_*.py'. Tests use local SQLite/R2 mocks and temporary files, including exact tag removal, collection grouping, provenance, WNE, storage reconciliation, unknown/insufficient history and incomplete scans. Browser syntax checked; live browser interaction, D1 deployment and actual filesystem scan still require user validation. No live account touched. Shared Basic auth is a pilot only; obtain DCT approval and implement per-user authorisation before wider use. No automatic deletion.
