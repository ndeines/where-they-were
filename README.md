# LA County — Where They Were

A quiet, architectural comic-monograph web app for exploring **location of death** across the public archive of the [Los Angeles County Department of Medical Examiner](https://me.lacounty.gov/case-search/) (**182,857 anonymized records, 1941–2026**, after excluding 2,588 blank or general/unspecified entries from 185,445 archived rows), normalized with **Getty's CC0 Art & Architecture Thesaurus (AAT)**.

## Highlights

- **Full Public Archive (182,857 Specified Records, 1941–2026)**: Stored in a gzipped columnar format (`data/cases_bundle.json.gz`, `934.9 KB`) and decoded natively in the browser via `DecompressionStream('gzip')` for fast cross-filtering without a backend. The **1,676 blank** and **912 general/unspecified** entries (including 10 redacted literal street addresses) are omitted from both the explorer and CSV export and documented in the **About** page.
- **Calm Progressive-Disclosure UI**: Default view focuses on the street scene, site headline sentence, and decade-binned age profile overlaid against the LA County baseline. Deeper views live behind four quiet underline tabs covering complete-archive fields only: **`Age profile`**, **`Rarity & time`** (log/rank spectrum, 12-month calendar grid, `Months | Years` toggle covering 2000–2026, and rare anomaly scatter), **`AAT`**, and **`Records`** (every `Case #` links out to `me.lacounty.gov` for full per-case details including Manner and Cause A).
- **Minimalist Architectural Icons**: Every one of the **73** canonical location types uses its own crisp `24×24` hairline-stroke SVG elevation/plan glyph in a flat, muted editorial diagram style.
- **Time-of-Day LA Streetscape**: Four matched isometric LA street scenes crossfade automatically to match the viewer's local timezone (**Morning**, **Afternoon**, **Dusk**, **Night**), with manual preview controls inside `Filters` (or `?time=morning|afternoon|dusk|night`).
- **Getty AAT Normalization (73 / 73 Verified)**: Consolidates **1,755 raw investigator strings** (including legacy 6-character codes, hospital abbreviations, and typos) into **73 canonical types**—all mapped to live-verified Getty AAT CC0 IDs, preferred labels, parent hierarchies, and taxonomy notes (separating `Shooting Range`, `Golf Course`, `Amusement Park`, `Gym / Fitness / Sports`, `Mobile Home / Trailer`, `Aircraft / In Flight` vs `Airport / Terminal`, `Cemetery` vs `Morgue / Forensic / Funeral`, `Library` vs `Cultural / Entertainment Venue`, and `Basement` vs `Cabin / Ranch / Barn / ADU`). Toggle **`Raw Entries`** inside `Filters` to inspect original unedited wording.
- **Rare-First Discovery**: `Rare ≤15` filter, rarity tiers, `Somewhere rare` button (shortcut: `R`), Era cohorts (`All`, `2020–26`, `2010–19`, `Pre-2010`), and rare historical categories surfaced from the archive (`Hyperbaric Chamber`, `Attic`, `Racetrack`, `Cargo / Shipping Container`, `Shooting Range`, `Golf Course`, `Amusement Park`, `Library`).
- **Scoped Header `CSV ▾`**: Exports `This site`, `Filtered view`, or `Full archive` (182,857 rows, 12 identical columns including `death_date`, `aat_id`, `aat_label`, `aat_hierarchy`, and `case_url`) via chunked Blob generation, matching `data/la_coroner_locations.csv`.

## Privacy Note

First and last names (`NameFirst`, `NameLast`) are **stripped immediately during ingestion** and are never written to CSV, JSON, or HTML. Ten literal street-number addresses were redacted and excluded alongside other unspecified entries. Per-case `Mode`, `Cause A`, `Gender`, and `Race` are omitted rather than partially sampled; case numbers link out to the official public record on `me.lacounty.gov`.

## Files

- `index.html`, `styles.css`, `app.js` — Zero-dependency interactive web app (desktop & mobile responsive)
- `standalone.html` — Single self-contained portable build (embeds gzipped 182,857-record bundle and all 4 street scenes)
- `assets/banner_morning.jpg`, `banner_afternoon.jpg`, `banner_dusk.jpg`, `banner_night.jpg` — Matched architectural LA street scenes
- `assets/place_atlas.jpg` — About tab floating specimen atlas plate (all 73 canonical places scaled by prevalence, `2 + 6 + 8×8 + 1` rows)
- `fetch_data.py` & `fetch_full_archive.py` — Respectful full-archive public API fetchers (`me.lacounty.gov/wp-json/caseSearch/v1/`)
- `update_archive.py` — Respectful incremental monthly updater (re-checks recent pages with a 45-day overlap window and rewrites `data/cases_bundle.json.gz` atomically)
- `.github/workflows/monthly-update.yml` — Scheduled GitHub Actions workflow running on the 1st of each month (`11:17 UTC`) to refresh data and redeploy Pages
- `renormalize.py` & `normalize_aat.py` — Canonical cleanup & Getty AAT CC0 resolver
- `build_full_bundle.py` & `build_standalone.py` — Columnar-v2 gzip bundler, flat CSV exporter & standalone HTML builder
- `data/cases_bundle.json`, `data/cases_bundle.json.gz`, `data/la_coroner_locations.csv`, `data/aat_mapping.json`

## Automated Monthly Updates

`.github/workflows/monthly-update.yml` runs `update_archive.py` on the **1st of each month at 11:17 UTC** (and can be triggered manually with `workflow_dispatch`, including a `dry_run` toggle). It fetches only recent `pageSize=1000` pages back to a 45-day overlap window (usually 2 requests), strips names immediately in memory, commits any updated `data/cases_bundle.json.gz`, and redeploys GitHub Pages.

## Maintenance Note — Reconciling Place Categories

If any future changes add, remove, rename, merge, split, or substantially re-rank the canonical place categories in `renormalize.py` / `normalize_aat.py` / `build_full_bundle.py`, be sure to reconcile **`assets/place_atlas.jpg`** (plus its caption and `alt` text in `index.html`) so the About tab specimen plate stays 1:1 with the dataset.

## Running Locally

Open `standalone.html` directly in any modern browser, or serve the folder locally:

```bash
python3 -m http.server 8765
```
