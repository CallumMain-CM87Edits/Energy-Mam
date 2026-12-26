# Energy Media Library V1.5

V1.5 is a presentation and discovery update to the existing Energy MAM, not a new database or catalogue. It follows the shared Energy Hub design standard in docs/ENERGY-HUB-DESIGN-STANDARD.md. The original files stay in LucidLink.

## Deploy over V1.4 / V1.4.1

1. Keep a copy of your current GitHub commit as a rollback point.
2. Extract this ZIP. Copy the contents into the existing repository root (do not create a nested V1.5 directory). Replace matching source files. Keep your existing live wrangler.toml, D1 and R2 bindings, and Cloudflare secrets. The included wrangler.toml.example is only a reference.
3. Commit and push through the existing GitHub-to-Cloudflare deployment. No new SQL migrations are required if V1.4 is working and migration 004 is already applied. Do not rerun an import simply for V1.5.
4. Visit https://energy-mam-v1.callun-main.workers.dev, sign in normally, and hard refresh (Mac: Cmd+Shift+R).
5. Run the acceptance checks below. Roll back to your previous working deployment if necessary. No schema changes are introduced by V1.5.

## What's changed

- Search-first home with brand/year/month filters, real recently added projects and a year-in-review directory. Recent projects are ordered by the latest known added-to-Lucid date on eligible clips in each project, never guessed from filenames or modification times. Projects without dates remain findable in the catalogue.
- Shared Energy branding and navigation to the Booking System and Editorial Hub. The links match the supplied project source; their live deployment was not checked.
- Gallery and compact list views; name, date, duration and size sorting. Layout and colour-theme preference are saved locally in the browser.
- Company/person/event tags and project folders, with the selected date filters carried through drill-downs. Original filename, stable ID and path remain available in File details.
- Existing metadata editing, tag removal, bulk selection, open file/folder, copy links, storage and archive workflow remain in place.
- Local Classic audit date importer recognises 1.0, 1.1 and 1.2. No raw audit files are uploaded by the browser or contained in the release.
- The package includes the existing project-brand SVG and locally hosted Barlow Condensed bold with its licence. Figtree is specified as the preferred UI font but is not bundled because no local font was available: system sans-serif is used where Figtree is not installed.

## Acceptance checks after deployment

- Confirm default Home opens and shows real recent projects and known years; search a known company, e.g. 3T.
- Choose a year and month; open ADIPEC 2026 and a project folder; check that the date filter remains applied.
- Switch between Gallery and List; sort by date added and size; check older or unknown-date results.
- Open file and Open folder on a known asset in an authorised LucidLink session; copy its link.
- On a safe test asset, confirm editing, tag removal and bulk selection are still available. Only save intended changes.
- Check storage totals and the 4.5 TB allocation; compare with V1.4 values.
- Switch light/dark, refresh, and check a narrow browser window.
- Check both sibling hub links. Authentication remains independent and unchanged.

## Verification and limitations

Local Worker/database tests exercise the new read-only homepage, year counts, date/sort behaviour and existing metadata/import/collection/storage functions. Python audit and storage tests include schema 1.1. JavaScript syntax and static HTML references checked. An optional browser smoke test is included at tests/browser-smoke.mjs (requires Playwright and its Chromium browser; optional CHROMIUM_PATH points to a custom browser). Browser execution was blocked in the build environment by an unavailable Chromium executable. Full visual and click-through testing remains the deployment acceptance step. No live Worker or real catalogue was accessed or changed during build.

## Roadmap

V2: automated weekday 09:30 UK-time sync, incremental audits/thumbnails, weekly reconciliation and missed-run recovery. See docs/V2-AUTOMATION-PLAN.md. V3: AI enrichment, separate from this release. Old setup, audit import, and schema instructions are retained in docs/. Stock footage remains parked.
