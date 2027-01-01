#!/usr/bin/env python3
"""
Respectful incremental monthly updater for LA County Medical Examiner records.

Designed to run both locally and in GitHub Actions without needing raw
gitignored archive files: reconstructs existing specified records directly from
`data/cases_bundle.json.gz`, queries only the most recent pages (with a small
date overlap window to catch late-posted or amended entries), merges updates,
and rewrites `data/cases_bundle.json.gz` atomically.

Privacy invariant: NameFirst and NameLast are stripped immediately in memory
upon receipt and never written to disk, logs, CSV, JSON, or HTML.

Note: If canonical place categories ever change (added, removed, renamed,
merged, split, or re-ranked), reconcile assets/place_atlas.jpg (the About tab
73-place specimen atlas plate), its caption/alt text in index.html, and
README.md to match.
"""

import argparse
import csv
import gzip
import json
import os
import re
import sys
import tempfile
import time
import urllib.parse
import urllib.request
from collections import Counter
from datetime import datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(ROOT, "data")
BUNDLE_GZ = os.path.join(DATA_DIR, "cases_bundle.json.gz")
BUNDLE_JSON = os.path.join(DATA_DIR, "cases_bundle.json")
CSV_PATH = os.path.join(DATA_DIR, "la_coroner_locations.csv")
AAT_PATH = os.path.join(DATA_DIR, "aat_mapping.json")

sys.path.insert(0, ROOT)
from renormalize import EXCLUDED_CANONICAL, normalize  # noqa: E402

BASE_URL = "https://me.lacounty.gov/wp-json/caseSearch/v1"
HEADERS = {
    "User-Agent": "LA-Coroner-Location-Explorer/1.0 (civic data visualization research; monthly incremental sync)",
    "Accept": "application/json",
}

ADDR_RE = re.compile(
    r"^\d{3,}\s+.*\b(CIR|ST|STREET|AVE|AVENUE|BLVD|RD|ROAD|DR|DRIVE|LN|LANE|WAY|CT)\b",
    re.I,
)


def parse_age(age_str, age_val):
    if age_str:
        s = str(age_str).strip().lower()
        if any(u in s for u in ("month", "mo", "week", "wk", "day", "hour", "hr", "minute", "fetal", "stillborn", "newborn")):
            return 0
    raw = age_val if age_val is not None else age_str
    if raw is None:
        return -1
    s = str(raw).strip()
    m = re.match(r"^(\d+)", s)
    if m:
        age = int(m.group(1))
        if 0 <= age <= 125:
            return age
    return -1


def parse_date(date_str):
    if not date_str:
        return None
    s = str(date_str).strip()
    for fmt in ("%m/%d/%Y", "%Y-%m-%d"):
        try:
            return datetime.strptime(s, fmt)
        except ValueError:
            continue
    return None


def unpack_date(ym_val, day_val):
    if not ym_val or ym_val <= 0:
        return ""
    y = 1900 + (ym_val >> 4)
    m = ym_val & 0x0F
    if y < 1900 or m < 1 or m > 12:
        return ""
    if day_val and 1 <= day_val <= 31:
        return f"{y:04d}-{m:02d}-{day_val:02d}"
    return f"{y:04d}-{m:02d}"


def fetch_json(url, retries=3, pause=1.5):
    req = urllib.request.Request(url, headers=HEADERS)
    for attempt in range(retries + 1):
        try:
            with urllib.request.urlopen(req, timeout=45) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception as exc:
            if attempt == retries:
                raise RuntimeError(f"Failed after {retries + 1} attempts: {exc}") from exc
            wait = pause * (2 ** attempt)
            print(f"    retry {attempt + 1} in {wait:.1f}s ({exc})", flush=True)
            time.sleep(wait)


def fetch_recent_pages(cutoff_date_str, page_size=1000, max_pages=10, pause=1.0):
    fetched_cases = []
    reported_total = 0
    pages_fetched = 0

    for page_num in range(1, max_pages + 1):
        params = {
            "pageNumber": page_num,
            "pageSize": page_size,
            "NameFirst": "",
            "NameLast": "",
            "Age": "",
            "DeathDate": "",
            "CaseNum": "",
            "sortColumn": "DeathDate",
            "sortOrder": "DESC",
        }
        url = f"{BASE_URL}/case?{urllib.parse.urlencode(params)}"
        data = fetch_json(url)
        pages_fetched += 1

        cases = data.get("cases") or []
        if not cases:
            if page_num == 1:
                raise RuntimeError("Page 1 returned 0 cases; aborting without modifying archive.")
            break

        reported_total = max(reported_total, int(data.get("totalRecords") or 0))
        total_pages = int(data.get("totalPages") or 0)

        page_dates = []
        for c in cases:
            # Strip NameFirst and NameLast immediately by only extracting anonymized fields
            cid = str(c.get("CaseNum") or "").strip()
            dt = parse_date(c.get("DeathDate"))
            dstr = dt.strftime("%Y-%m-%d") if dt else ""
            if dstr:
                page_dates.append(dstr)
            age = parse_age(c.get("AgeString"), c.get("Age"))
            raw_place = (c.get("DeathPlace") or "").strip()
            fetched_cases.append((cid, age, dstr, raw_place))

        oldest_on_page = min(page_dates) if page_dates else ""
        newest_on_page = max(page_dates) if page_dates else ""
        print(
            f"  [page {page_num:2d}] +{len(cases):4d} rows ({oldest_on_page or '?'} .. {newest_on_page or '?'}) "
            f"| reported total: {reported_total:,}",
            flush=True,
        )

        if total_pages and page_num >= total_pages:
            break
        if cutoff_date_str and oldest_on_page and oldest_on_page < cutoff_date_str:
            print(f"  Reached overlap cutoff ({oldest_on_page} < {cutoff_date_str}); stopping politely.", flush=True)
            break
        if page_num < max_pages:
            time.sleep(pause)

    return fetched_cases, reported_total, pages_fetched


def atomic_write_bytes(path, data_bytes):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(dir=os.path.dirname(os.path.abspath(path)), prefix=".tmp_")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data_bytes)
        os.replace(tmp_path, path)
    except Exception:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)
        raise


def atomic_write_gzip(path, raw_bytes):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    fd, tmp_path = tempfile.mkstemp(dir=os.path.dirname(os.path.abspath(path)), prefix=".tmp_", suffix=".gz")
    try:
        with os.fdopen(fd, "wb") as raw_f:
            with gzip.GzipFile(filename="", mode="wb", compresslevel=9, fileobj=raw_f, mtime=0) as gz:
                gz.write(raw_bytes)
        os.replace(tmp_path, path)
    except Exception:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)
        raise


def build_bundle_and_csv(records_by_id, aat, meta, write_local_csv=False, write_local_json=False):
    places_set = set()
    zones_set = set()
    raw_set = set()
    parsed = []
    unmapped_canon = Counter()
    dates = []

    for cid, (age, dstr, rp) in records_by_id.items():
        canon, zone = normalize(rp)
        if canon in EXCLUDED_CANONICAL:
            continue
        places_set.add(canon)
        zones_set.add(zone)
        raw_set.add(rp)
        if canon not in aat:
            unmapped_canon[canon] += 1

        y, m, d = 0, 0, 0
        if dstr and len(dstr) >= 7:
            y = int(dstr[:4])
            m = int(dstr[5:7])
            if len(dstr) >= 10:
                try:
                    d = int(dstr[8:10])
                except ValueError:
                    d = 0
            dates.append(dstr)

        parsed.append((cid, age, y, m, d, dstr, canon, zone, rp))

    places_list = sorted(places_set)
    zones_list = sorted(zones_set)
    raw_list = sorted(raw_set)
    p_idx = {p: i for i, p in enumerate(places_list)}
    z_idx = {z: i for i, z in enumerate(zones_list)}
    r_idx = {r: i for i, r in enumerate(raw_list)}

    parsed.sort(key=lambda t: (t[5] or "", t[0]), reverse=True)

    ids, ages, ym, d_col, p_col, z_col, r_col = [], [], [], [], [], [], []
    for cid, age, y, m, d, _dstr, canon, zone, rp in parsed:
        ids.append(cid)
        ages.append(age)
        ym.append(((y - 1900) << 4) | m if y >= 1900 else 0)
        d_col.append(d)
        p_col.append(p_idx[canon])
        z_col.append(z_idx[zone])
        r_col.append(r_idx[rp])

    aat_active = {p: aat[p] for p in places_list if p in aat}
    aat_verified = sum(1 for v in aat_active.values() if v.get("aatId"))

    updated_meta = dict(meta)
    updated_meta.update({
        "sourceUrl": "https://me.lacounty.gov/case-search/",
        "sampleCount": len(parsed),
        "dateMin": min(dates) if dates else "",
        "dateMax": max(dates) if dates else "",
        "uniqueCanonicalPlaces": len(places_list),
        "uniqueRawPlaces": len(raw_list),
        "aatVerifiedCount": aat_verified,
        "aatSource": "https://data.getty.edu/vocab/sparql (CC0)",
        "updateSchedule": "monthly",
    })

    bundle = {
        "format": "columnar-v2",
        "meta": updated_meta,
        "places": places_list,
        "zones": zones_list,
        "rawPlaces": raw_list,
        "aat": aat_active,
        "id": ids,
        "age": ages,
        "ym": ym,
        "d": d_col,
        "p": p_col,
        "z": z_col,
        "r": r_col,
    }

    raw_bytes = json.dumps(bundle, separators=(",", ":")).encode("utf-8")
    atomic_write_gzip(BUNDLE_GZ, raw_bytes)
    if write_local_json:
        atomic_write_bytes(BUNDLE_JSON, raw_bytes)

    if write_local_csv:
        fd, tmp_csv = tempfile.mkstemp(dir=DATA_DIR, prefix=".tmp_", suffix=".csv")
        try:
            with os.fdopen(fd, "w", encoding="utf-8", newline="") as f:
                w = csv.writer(f)
                w.writerow([
                    "case_num", "death_date", "year", "month", "age",
                    "place_canonical", "place_raw", "zone",
                    "aat_id", "aat_label", "aat_hierarchy", "case_url",
                ])
                for cid, age, y, m, _d, dstr, canon, zone, rp in parsed:
                    a = aat.get(canon, {})
                    w.writerow([
                        cid, dstr, y or "", m or "", age if age >= 0 else "",
                        canon, rp, zone,
                        f"aat:{a['aatId']}" if a.get("aatId") else "",
                        a.get("aatLabel") or "",
                        " > ".join(a.get("hierarchy") or []),
                        f"https://me.lacounty.gov/case-detail/?caseNumber={cid}",
                    ])
            os.replace(tmp_csv, CSV_PATH)
        except Exception:
            if os.path.exists(tmp_csv):
                os.remove(tmp_csv)
            raise

    return bundle, len(raw_bytes), unmapped_canon


def main():
    parser = argparse.ArgumentParser(description="Incrementally update LA County Medical Examiner bundle.")
    parser.add_argument("--overlap-days", type=int, default=45, help="Days before existing dateMax to re-check for late/amended entries.")
    parser.add_argument("--page-size", type=int, default=1000, help="Cases per API page (kept small for polite polling).")
    parser.add_argument("--max-pages", type=int, default=10, help="Safety cap on API pages per run.")
    parser.add_argument("--pause", type=float, default=1.0, help="Delay in seconds between API page requests.")
    parser.add_argument("--dry-run", action="store_true", help="Fetch and report changes without modifying any files.")
    parser.add_argument("--write-local", action="store_true", help="Force rewriting gitignored data/cases_bundle.json and data/la_coroner_locations.csv.")
    parser.add_argument("--allow-shrink", action="store_true", help="Allow archiveTotalRecords to drop >5%% without aborting.")
    parser.add_argument("--fixtures-json", default="", help="Offline JSON fixture file ({totalRecords, cases}) for testing.")
    parser.add_argument("--summary-file", default="", help="Optional path to write a Markdown summary of the update.")
    args = parser.parse_args()

    if not os.path.exists(BUNDLE_GZ):
        print(f"ERROR: missing {BUNDLE_GZ}", file=sys.stderr)
        return 1

    with gzip.open(BUNDLE_GZ, "rt", encoding="utf-8") as f:
        existing = json.load(f)
    aat = json.load(open(AAT_PATH, encoding="utf-8"))

    prev_meta = existing.get("meta", {})
    prev_total = int(prev_meta.get("archiveTotalRecords") or 0)
    prev_count = int(prev_meta.get("sampleCount") or len(existing["id"]))
    prev_date_max = prev_meta.get("dateMax") or ""
    prev_canon_count = int(prev_meta.get("uniqueCanonicalPlaces") or len(existing["places"]))
    prev_excluded_total = int(prev_meta.get("excludedUnspecifiedCount") or 0)
    prev_excluded_blank = int(prev_meta.get("excludedBlankCount") or 0)
    prev_excluded_general = int(prev_meta.get("excludedGeneralCount") or 0)
    prev_redacted = int(prev_meta.get("redactedAddressCount") or 0)

    # Reconstruct existing anonymized kept records from columnar-v2 arrays
    raw_places = existing["rawPlaces"]
    records_by_id = {}
    for cid, age, ym_v, d_v, r_v in zip(
        existing["id"], existing["age"], existing["ym"], existing["d"], existing["r"]
    ):
        records_by_id[cid] = (age, unpack_date(ym_v, d_v), raw_places[r_v])

    cutoff_str = ""
    if prev_date_max:
        dt_max = parse_date(prev_date_max)
        if dt_max:
            cutoff_str = (dt_max - timedelta(days=max(0, args.overlap_days))).strftime("%Y-%m-%d")

    print(
        f"Loaded {len(records_by_id):,} existing records (dateMax={prev_date_max or '?'}, "
        f"reportedTotal={prev_total:,}). Overlap cutoff: {cutoff_str or 'none'}.",
        flush=True,
    )

    if args.fixtures_json:
        fx = json.load(open(args.fixtures_json, encoding="utf-8"))
        reported_total = int(fx.get("totalRecords") or prev_total)
        fetched_cases = []
        for c in fx.get("cases") or []:
            dt = parse_date(c.get("DeathDate"))
            dstr = dt.strftime("%Y-%m-%d") if dt else ""
            fetched_cases.append((
                str(c.get("CaseNum") or "").strip(),
                parse_age(c.get("AgeString"), c.get("Age")),
                dstr,
                (c.get("DeathPlace") or "").strip(),
            ))
        pages_fetched = 1
    else:
        fetched_cases, reported_total, pages_fetched = fetch_recent_pages(
            cutoff_date_str=cutoff_str,
            page_size=args.page_size,
            max_pages=args.max_pages,
            pause=args.pause,
        )

    if prev_total and reported_total and reported_total < int(prev_total * 0.95) and not args.allow_shrink:
        raise RuntimeError(
            f"Safety abort: API reported {reported_total:,} records (<95% of previous {prev_total:,}). "
            "Pass --allow-shrink if this is expected."
        )

    added = 0
    updated = 0
    removed_to_excluded = 0
    new_excl_blank = 0
    new_excl_general = 0
    new_redacted = 0
    seen_fetched = set()

    for cid, age, dstr, raw_place in fetched_cases:
        if not cid or cid in seen_fetched:
            continue
        seen_fetched.add(cid)

        rp = raw_place.strip() if raw_place and raw_place.strip() else "(blank)"
        is_redacted = False
        if ADDR_RE.match(rp):
            rp = "[Street address redacted]"
            is_redacted = True

        canon, _zone = normalize(rp)
        if canon in EXCLUDED_CANONICAL:
            if cid in records_by_id:
                del records_by_id[cid]
                removed_to_excluded += 1
            if not prev_date_max or (dstr and dstr > prev_date_max):
                if canon == "Unspecified / Blank":
                    new_excl_blank += 1
                else:
                    new_excl_general += 1
                if is_redacted:
                    new_redacted += 1
            continue

        new_tuple = (age, dstr, rp)
        old_tuple = records_by_id.get(cid)
        if old_tuple is None:
            records_by_id[cid] = new_tuple
            added += 1
        elif old_tuple != new_tuple:
            records_by_id[cid] = new_tuple
            updated += 1

    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    new_total = max(prev_total, reported_total) if reported_total else prev_total
    new_kept_count = len(records_by_id)
    new_excluded_total = max(prev_excluded_total, new_total - new_kept_count) if new_total else prev_excluded_total

    changed_records = added > 0 or updated > 0 or removed_to_excluded > 0
    new_meta = dict(prev_meta)
    new_meta.update({
        "fetchedAt": now_iso,
        "lastNewDataAt": now_iso if changed_records else (prev_meta.get("lastNewDataAt") or prev_meta.get("fetchedAt") or now_iso),
        "lastPullAdded": added,
        "lastPullUpdated": updated,
        "lastPullPages": pages_fetched,
        "archiveTotalRecords": new_total,
        "excludedUnspecifiedCount": new_excluded_total,
        "excludedBlankCount": prev_excluded_blank + new_excl_blank,
        "excludedGeneralCount": prev_excluded_general + new_excl_general,
        "redactedAddressCount": prev_redacted + new_redacted,
        "updateSchedule": "monthly",
    })

    lines = [
        f"## Monthly Archive Update ({now_iso[:10]})",
        "",
        f"- **Checked:** `{now_iso}` ({pages_fetched} API page{'s' if pages_fetched != 1 else ''}, {len(seen_fetched):,} recent cases inspected)",
        f"- **New specified records:** `+{added:,}`",
        f"- **Updated existing records:** `{updated:,}`",
        f"- **Total specified records:** `{prev_count:,}` → `{new_kept_count:,}`",
        f"- **Reported county archive total:** `{prev_total:,}` → `{new_total:,}`",
        f"- **Mode:** `{'dry-run' if args.dry_run else 'live write'}`",
    ]

    if not args.dry_run:
        write_local_json = args.write_local or os.path.exists(BUNDLE_JSON)
        write_local_csv = args.write_local or os.path.exists(CSV_PATH)
        bundle, raw_len, unmapped_canon = build_bundle_and_csv(
            records_by_id, aat, new_meta,
            write_local_csv=write_local_csv,
            write_local_json=write_local_json,
        )
        m = bundle["meta"]
        lines.append(f"- **Date span:** `{m['dateMin']}` .. `{m['dateMax']}`")
        lines.append(f"- **Bundle size:** `{os.path.getsize(BUNDLE_GZ) / 1024:.1f} KB` gz (`{raw_len / (1024*1024):.2f} MB` raw)")
        if m["uniqueCanonicalPlaces"] != prev_canon_count:
            lines.append(
                f"- **Note:** Canonical place count changed (`{prev_canon_count}` → `{m['uniqueCanonicalPlaces']}`). "
                "Reconcile `assets/place_atlas.jpg` and its About caption/alt text."
            )
        if unmapped_canon:
            lines.append(f"- **Warning:** {len(unmapped_canon)} canonical label(s) missing from `data/aat_mapping.json`: {', '.join(sorted(unmapped_canon))}")
    else:
        max_date_seen = max((v[1] for v in records_by_id.values() if v[1]), default=prev_date_max)
        lines.append(f"- **Projected dateMax:** `{max_date_seen}`")

    summary_text = "\n".join(lines) + "\n"
    print("\n" + summary_text, flush=True)
    if args.summary_file:
        os.makedirs(os.path.dirname(os.path.abspath(args.summary_file)), exist_ok=True)
        with open(args.summary_file, "w", encoding="utf-8") as f:
            f.write(summary_text)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
