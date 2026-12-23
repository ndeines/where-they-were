#!/usr/bin/env python3
"""
Respectful, resumable full-archive fetcher for LA County Medical Examiner.
Fetches all 38 pages (pageSize=5000 -> ~185,445 public cases, 1941-2026).

Privacy: NameFirst and NameLast are stripped immediately upon receipt and
NEVER written to disk.
"""

import csv
import json
import os
import re
import time
import urllib.parse
import urllib.request
from collections import Counter
from datetime import datetime, timezone

BASE_URL = "https://me.lacounty.gov/wp-json/caseSearch/v1"
ROOT = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(ROOT, "data")
PAGES_DIR = os.path.join(DATA_DIR, "archive_pages")
os.makedirs(PAGES_DIR, exist_ok=True)

HEADERS = {
    "User-Agent": "LA-Coroner-Location-Explorer/1.0 (civic data visualization research)",
    "Accept": "application/json",
}

PAGE_SIZE = 5000


def fetch_json(url, retries=3, pause=1.0):
    req = urllib.request.Request(url, headers=HEADERS)
    for attempt in range(retries + 1):
        try:
            with urllib.request.urlopen(req, timeout=45) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception as e:
            if attempt == retries:
                raise RuntimeError(f"Failed after {retries + 1} attempts: {e}")
            wait = pause * (2 ** attempt)
            print(f"    retry {attempt + 1} in {wait:.1f}s ({e})", flush=True)
            time.sleep(wait)


def parse_age(age_str, age_val):
    if age_str:
        s = str(age_str).strip().lower()
        if any(u in s for u in ("month", "mo", "week", "wk", "day", "hour", "hr", "minute", "fetal", "stillborn", "newborn")):
            return 0
    raw = age_val if age_val is not None else age_str
    if raw is None:
        return None
    s = str(raw).strip()
    m = re.match(r"^(\d+)", s)
    if m:
        age = int(m.group(1))
        if 0 <= age <= 125:
            return age
    return None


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


def load_existing_enriched():
    """Preserve our 200 previously fetched caseDetail enrichments from CSV."""
    csv_path = os.path.join(DATA_DIR, "la_coroner_locations.csv")
    cache_path = os.path.join(DATA_DIR, "enriched_cache.json")
    enriched = {}
    if os.path.exists(cache_path):
        enriched.update(json.load(open(cache_path, encoding="utf-8")))
    if os.path.exists(csv_path):
        with open(csv_path, encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                if row.get("mode"):
                    enriched[row["case_num"]] = {
                        "mode": row["mode"],
                        "gender": row.get("gender") or "Unknown",
                        "race": row.get("race") or "Unknown",
                        "cause": row.get("cause_category") or "Pending / Deferred",
                        "causeRaw": row.get("cause_raw") or "",
                    }
    with open(cache_path, "w", encoding="utf-8") as f:
        json.dump(enriched, f, separators=(",", ":"))
    print(f"Preserved {len(enriched)} existing caseDetail enrichments in enriched_cache.json", flush=True)
    return enriched


def fetch_page(page_num):
    out_file = os.path.join(PAGES_DIR, f"p_{page_num:02d}.json")
    if os.path.exists(out_file):
        cached_payload = json.load(open(out_file, encoding="utf-8"))
        if cached_payload.get("rows"):
            return cached_payload, True
        os.remove(out_file)

    params = {
        "pageNumber": page_num,
        "pageSize": PAGE_SIZE,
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
    cases = data.get("cases", [])
    if not cases:
        raise RuntimeError(f"Page {page_num} returned 0 cases")

    # Strip NameFirst and NameLast IMMEDIATELY before saving!
    clean = []
    for c in cases:
        dt = parse_date(c.get("DeathDate"))
        age = parse_age(c.get("AgeString"), c.get("Age"))
        raw_place = (c.get("DeathPlace") or "").strip()
        clean.append([
            str(c.get("CaseNum") or "").strip(),
            age if age is not None else -1,
            dt.strftime("%Y-%m-%d") if dt else "",
            raw_place,
        ])

    payload = {
        "page": page_num,
        "totalRecords": int(data.get("totalRecords", 0)),
        "totalPages": int(data.get("totalPages", 0)),
        "rows": clean,
    }
    with open(out_file, "w", encoding="utf-8") as f:
        json.dump(payload, f, separators=(",", ":"))
    return payload, False


def main():
    load_existing_enriched()
    t0 = time.time()

    first, cached = fetch_page(1)
    total_pages = first["totalPages"] or 38
    total_records = first["totalRecords"]
    print(f"Archive reports {total_records} records across {total_pages} pages (pageSize={PAGE_SIZE}).", flush=True)
    print(f"  [ 1/{total_pages:2d}] {'cached' if cached else 'fetched'} +{len(first['rows'])} ({first['rows'][-1][2]} .. {first['rows'][0][2]})", flush=True)

    for p in range(2, total_pages + 1):
        try:
            payload, cached = fetch_page(p)
            rows = payload["rows"]
            d_hi = rows[0][2] if rows else "?"
            d_lo = rows[-1][2] if rows else "?"
            tag = "cached" if cached else "fetched"
            print(f"  [{p:2d}/{total_pages:2d}] {tag:7s} +{len(rows):4d} ({d_lo} .. {d_hi})", flush=True)
            if not cached:
                time.sleep(0.35)
        except Exception as e:
            print(f"  [{p:2d}/{total_pages:2d}] ERROR: {e}", flush=True)

    # Deduplicate and inspect summary
    seen = set()
    all_rows = []
    raw_counts = Counter()
    year_counts = Counter()
    for p in range(1, total_pages + 1):
        fpath = os.path.join(PAGES_DIR, f"p_{p:02d}.json")
        if not os.path.exists(fpath):
            continue
        payload = json.load(open(fpath, encoding="utf-8"))
        for r in payload["rows"]:
            cid = r[0]
            if not cid or cid in seen:
                continue
            seen.add(cid)
            all_rows.append(r)
            rp = r[3] if r[3] else "(blank)"
            raw_counts[rp] += 1
            if r[2]:
                year_counts[r[2][:4]] += 1

    merged_path = os.path.join(DATA_DIR, "full_archive_clean.json")
    with open(merged_path, "w", encoding="utf-8") as f:
        json.dump({
            "fetchedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "archiveTotalReported": total_records,
            "uniqueCount": len(all_rows),
            "rows": all_rows,
        }, f, separators=(",", ":"))

    elapsed = time.time() - t0
    print(f"\nDONE in {elapsed:.1f}s!")
    print(f"  Unique anonymized records: {len(all_rows):,} (of {total_records:,} reported)")
    print(f"  Unique raw DeathPlace strings: {len(raw_counts):,}")
    print(f"  Year span: {min(year_counts)} .. {max(year_counts)} ({len(year_counts)} distinct years)")
    print(f"  Merged file: {merged_path} ({os.path.getsize(merged_path) / (1024*1024):.2f} MB)")
    print("\nTop 15 raw strings:")
    for k, v in raw_counts.most_common(15):
        print(f"  {v:7d}  {k}")
    print(f"\nRaw strings appearing exactly once: {sum(1 for _, v in raw_counts.items() if v == 1):,}")


if __name__ == "__main__":
    main()
