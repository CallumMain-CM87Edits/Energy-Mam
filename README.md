# Energy MAM V1.4 — year/month added to LucidLink

V1.4 adds year and month selectors across Assets, Projects & events, Companies, People and nested folder views. Projects appear if at least one indexed clip matches; drilling down keeps the selected dates and only shows matching files. Choose All years or Unknown date to browse without a known date. Years are discovered from confirmed manual dates and observed audit FileCreate events; choose a year to enable month. No mtime/filename date or first MAM scan date is substituted. A manually confirmed date takes precedence over audit-derived date. An upload date is not necessarily the filming date.

## Deployment
1. In Cloudflare D1 > energy-mam-v1 > Console, execute migrations/004_audit_dates.sql (additive, repeatable; V1.3 migration must already be present).
2. Overlay the archive on existing private GitHub repository root: replace src/worker.js, public/index.html, public/app.js, package.json and README.md; add migrations/004_audit_dates.sql, scripts/import_audit_dates.py and new tests/docs; the ZIP includes the full preceding source. Retain the live wrangler.toml and secrets. Do not upload audit logs to GitHub.
3. Deploy normally and hard refresh. Existing thumbnails, manually confirmed metadata and storage dashboard remain unchanged. No thumbnail or manifest reupload required. Test Unknown date, All years and one manually confirmed date; then confirm filters stay applied on project drill-down.

## Backfill upload dates from approved LucidLink Classic logs
Use authorised, completed audit logs (not .log.active). These samples confirm JSON Lines schemaVersion 1.0, UTC integer microseconds, action FileCreate, fileId string, entryPath and Move targetPath. These two examples contain no MOV/MP4 creation events in the scope, so they cannot backfill dates alone. Obtain historical logs covering actual video uploads, not only recent editing sessions. Keep raw files local and access-controlled, and only run with DCT approval.

On the Mac, from the extracted update root, use a directory containing the completed logs, or specific .log paths. The default is a dry run and uploads nothing:

```sh
uv run --no-project --python 3.12 python scripts/import_audit_dates.py "/path/to/approved/audit/logs"
```

After checking the output, import against the existing Worker:
```sh
uv run --no-project --python 3.12 python scripts/import_audit_dates.py "/path/to/approved/audit/logs" --url https://energy-mam-v1.callun-main.workers.dev --upload
```

Type YES and enter existing IMPORT_TOKEN when prompted. Only file identity, scoped creation path and FileCreate timestamp are sent; no original media, raw logs, employee names, host names or FileRead history. The Worker matches stable identity against existing catalogue assets and stores earliest observed creation in a separate additive table; earlier historical events can refine it; reruns are safe. The date represents the UK calendar day of the observed file creation, not proof of filming date, first ever recording, or completed upload. Copies with new identities are new creations. Out-of-scope and unmatched records are not attached; rerun after assets are indexed. Only Energy Voice and E-FWD currently indexed; WNE media indexing remains V2. Files with missing creation history stay unknown. This importer does not claim full audit coverage, reconstruct moves from logs or update archive/access history. It explicitly does not infer dates from FileRead, FileWritten or Move. Manual provenance remains separate.

## V2 plan
Weekdays 09:30 UK local time, weekly Monday reconciliation, missed-run catch-up; see docs/V2-AUTOMATION-PLAN.md. V1.4 does not schedule anything or automate thumbnails. Existing full-source V1.3 features are documented in docs/V1.3-UPDATE-REFERENCE.md.
Tests use local mocks; Cloudflare deployment and browser testing remain user validation. No live account or raw audit logs included in this ZIP.
