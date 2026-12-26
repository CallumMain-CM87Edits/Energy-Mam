# Energy MAM V1.2 — collection browsing and metadata management

For the running V1.1 Energy MAM with 5,745 metadata rows already imported.

## Install

1. Download and unzip the V1.2 update. Confirm the current Worker still works and record its deployment version for rollback.
2. In the existing **private** GitHub repository, replace these runtime files together:
   - `src/worker.js`
   - `public/index.html`
   - `public/app.js`
   - `public/style.css`
3. Optionally overlay the rest of this archive, including package.json, tests and documentation. Keep your existing live **wrangler.toml** and runtime secrets. The archive supplies only an example config; don't replace your actual config with it.
4. Commit to main and wait for the existing Cloudflare Git deployment to succeed.
5. Hard-refresh the MAM (Cmd+Shift+R on Mac).

No new database, migration, thumbnail upload, CSV import or credentials required. V1.1 migration must already have been applied; your completed import meets that prerequisite. Do not delete existing D1 or R2 resources. No actual media is moved, renamed or changed.

## Browse

- Click any company, project/event, confirmed person, unverified candidate or content type on an asset card. It opens a dedicated collection using exact metadata labels, not a substring search.
- Company pages group matching assets by the physical filming project roots in LucidLink. Known event folders (ADIPEC, ONS) split into their actual shoot subfolders for company views. If two shoots are in separate paths, they have separate cards. If multiple shoots share a single path without metadata distinction, this version cannot infer which belongs to which. Folder grouping follows current file paths, not virtual folder records.
- Project/event pages with a single physical root open at that root, showing immediate child folders and any files directly in the current folder.
- Click a folder to drill down as far as the existing directory structure goes. Folder cards include exact matching file counts and an existing representative preview if available.
- Use breadcrumbs, browser back, or Assets to return. View all files flattens the currently selected scope; Browse folders restores the hierarchy.
- The directory tabs Companies, Projects & events, and People list dynamic collections. The People page separates reviewed people, named video candidates and unverified project associations. Candidate associations aren't evidence of an appearance.
- Collections open with **All indexed videos**, including clips 15 seconds or less and failed records. Existing eligibility, brand and content filters, proxy/obsolete toggle and search remain available. Collection counts follow filters. Folders with no indexed videos or no matches to the active association are not displayed.
- Count and browse queries use the existing metadata sidecar and live asset paths; assets moved since enrichment no longer show stale metadata until it is reviewed/refreshed. No data duplicated in R2.

## Edit and bulk tag

1. Use **Edit metadata** on one asset, or select checkboxes / Select visible files and click Edit selected metadata. Selection can span pages within the current collection or search; changing filters or navigation clears it.
2. Tick the fields to change (typing in a field ticks it automatically). For bulk changes, unchecked fields stay untouched, checked empty fields clear their value unless append is selected.
3. Multiple companies, people and keywords are separated with semicolons. Append is enabled by default for bulk edits; turn it off deliberately to replace tags. Do not enter a confirmed person until each selected clip has been checked. Check the appearance confirmation only when true.
4. Enter the **existing IMPORT_TOKEN**, not browser password. The token is used only for the save request, never stored in browser storage or embedded in the code. Do not share this token with read-only users; it also authorises the catalogue importer. For wider team access replace the shared pilot authentication with organisation-managed identities, editor permissions and appropriate catalogue ACLs.
5. Save metadata. Changed rows become manually reviewed (verified status); this protects them from subsequent automatic CSV updates. A record that changes between opening and saving is rejected; reload and review. Bulk operations are sent in batches of 20, so errors can leave earlier batches saved. The UI reports how many saved; reload before retrying.

A company or project can be added by typing its label into an asset's edit fields. Its directory page becomes available automatically after saving. There is no independent organisation/person profile store yet; directories are derived from live labels, and project folders from physical paths. A company's name is an association and doesn't mean it is visibly present in every file.

## Check with your actual data

- **3T** company: the Dec 25 crawl lists 16 video files in Callum Main - 3T. Expect one shoot folder currently; clicking it should list the 16 files with All indexed videos selected.
- **ADIPEC 2026** project: 136 files in the original crawl, 18 immediate subfolders and one directly in the event root. Adipec Extra contains 26 files (13 direct, 13 in its nested folder).
- **Companies**: 49 labels in the first metadata review. Counts can change as you review the catalogue.
- Test opening an original file/folder, then edit a known asset using the import token. Search for the revised company/keyword and confirm the original media link and thumbnail remain intact.
- Check authenticated endpoints and site on desktop and mobile. If necessary roll back to the previous Cloudflare deployment; no schema rollback required.

## Testing and limitations

Run `npm test` with Node 24 and `python3 -m unittest discover -s tests -p 'test_*.py'`. Local SQLite/R2 mock tests cover exact whole-label association matching, directory counts, company project grouping, nested folder counts/direct files, authentication, protected edits, append, concurrency guards, existing thumbnail links and prior V1.1 behavior. A full-data API check used the 5,745-row private metadata review snapshot: ADIPEC and 3T totals and company directory matched; no live account accessed. Browser JavaScript syntax checked; the local Chromium executable was unavailable, so full browser interaction still needs a live smoke test.

No migration or independent company/person profile tables in this release. Dynamic grouping scans matching catalogue rows; monitor D1 usage as more brands are added. No automatic thumbnail scheduling or audit ingestion yet. Do not treat shared Basic auth as production authorisation for wider audiences; previews/metadata do not inherit LucidLink ACLs. Keep project rules and data private, with data-owner approval. V1.1 instructions are retained in docs/V1.1-UPDATE-REFERENCE.md; do not rerun those installation/import steps for V1.2.
