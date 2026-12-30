#!/usr/bin/env python3
"""
Normalize the FULL 185k LA County Medical Examiner archive against Getty AAT,
write the complete flat CSV (data/la_coroner_locations.csv), and build an
ultra-compact columnar JSON + gzip bundle (data/cases_bundle.json & .gz).

Note: If canonical place categories are added, removed, renamed, merged, split,
or re-ranked, reconcile assets/place_atlas.jpg (the About tab 73-place specimen
atlas plate), its caption/alt text in index.html, and README.md to match.
"""

import csv
import gzip
import json
import os
import re
from collections import Counter, defaultdict

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(ROOT, "data")
FULL_PATH = os.path.join(DATA_DIR, "full_archive_clean.json")
AAT_PATH = os.path.join(DATA_DIR, "aat_mapping.json")
BUNDLE_JSON = os.path.join(DATA_DIR, "cases_bundle.json")
BUNDLE_GZ = os.path.join(DATA_DIR, "cases_bundle.json.gz")
CSV_PATH = os.path.join(DATA_DIR, "la_coroner_locations.csv")

# Import our battle-tested, typo-proof canonical rules from renormalize.py
import sys
sys.path.insert(0, ROOT)
from renormalize import normalize, EXCLUDED_CANONICAL


def main():
    full = json.load(open(FULL_PATH, encoding="utf-8"))
    aat = json.load(open(AAT_PATH, encoding="utf-8"))

    raw_rows = full["rows"]
    print(f"Processing {len(raw_rows):,} full-archive records ...")

    places_set = set()
    zones_set = set()
    raw_set = set()
    parsed = []
    unmapped_canon = Counter()
    excluded_canon = Counter()
    dates = []

    addr_re = re.compile(r"^\d{3,}\s+.*\b(CIR|ST|STREET|AVE|AVENUE|BLVD|RD|ROAD|DR|DRIVE|LN|LANE|WAY|CT)\b", re.I)
    redacted_count = 0

    for cid, age, date_str, raw_place in raw_rows:
        rp = raw_place.strip() if raw_place and raw_place.strip() else "(blank)"
        if addr_re.match(rp):
            rp = "[Street address redacted]"
            redacted_count += 1
        canon, zone = normalize(rp)
        if canon in EXCLUDED_CANONICAL:
            excluded_canon[canon] += 1
            continue
        places_set.add(canon)
        zones_set.add(zone)
        raw_set.add(rp)
        if canon not in aat:
            unmapped_canon[canon] += 1

        y, m, d = 0, 0, 0
        if date_str and len(date_str) >= 7:
            y = int(date_str[:4])
            m = int(date_str[5:7])
            if len(date_str) >= 10:
                try:
                    d = int(date_str[8:10])
                except ValueError:
                    d = 0
            dates.append(date_str)

        parsed.append((cid, age, y, m, d, date_str, canon, zone, rp))

    places_list = sorted(places_set)
    zones_list = sorted(zones_set)
    raw_list = sorted(raw_set)
    p_idx = {p: i for i, p in enumerate(places_list)}
    z_idx = {z: i for i, z in enumerate(zones_list)}
    r_idx = {r: i for i, r in enumerate(raw_list)}

    # Sort newest first for nice default Case Ledger ordering
    parsed.sort(key=lambda t: (t[5] or "", t[0]), reverse=True)

    # Columnar parallel arrays (super compact & zero GC churn in browser!)
    ids = []
    ages = []
    ym = []
    d_col = []
    p_col = []
    z_col = []
    r_col = []

    # Write full flat CSV simultaneously (12 complete-coverage columns)
    with open(CSV_PATH, "w", encoding="utf-8", newline="") as f:
        w = csv.writer(f)
        w.writerow([
            "case_num", "death_date", "year", "month", "age",
            "place_canonical", "place_raw", "zone",
            "aat_id", "aat_label", "aat_hierarchy", "case_url",
        ])

        for i, (cid, age, y, m, d, dstr, canon, zone, rp) in enumerate(parsed):
            ids.append(cid)
            ages.append(age)
            ym.append(((y - 1900) << 4) | m if y >= 1900 else 0)
            d_col.append(d)
            p_col.append(p_idx[canon])
            z_col.append(z_idx[zone])
            r_col.append(r_idx[rp])

            a = aat.get(canon, {})
            case_url = f"https://me.lacounty.gov/case-detail/?caseNumber={cid}"
            w.writerow([
                cid, dstr, y or "", m or "", age if age >= 0 else "",
                canon, rp, zone,
                f"aat:{a['aatId']}" if a.get("aatId") else "",
                a.get("aatLabel") or "",
                " > ".join(a.get("hierarchy") or []),
                case_url,
            ])

    # Only attach AAT entries for active canonical places
    aat_active = {p: aat[p] for p in places_list if p in aat}
    aat_verified = sum(1 for v in aat_active.values() if v.get("aatId"))

    bundle = {
        "format": "columnar-v2",
        "meta": {
            "sourceUrl": "https://me.lacounty.gov/case-search/",
            "fetchedAt": full["fetchedAt"],
            "archiveTotalRecords": full["archiveTotalReported"],
            "sampleCount": len(parsed),
            "excludedUnspecifiedCount": sum(excluded_canon.values()),
            "excludedBlankCount": excluded_canon.get("Unspecified / Blank", 0),
            "excludedGeneralCount": excluded_canon.get("General / Unspecified", 0),
            "redactedAddressCount": redacted_count,
            "dateMin": min(dates) if dates else "",
            "dateMax": max(dates) if dates else "",
            "uniqueCanonicalPlaces": len(places_list),
            "uniqueRawPlaces": len(raw_list),
            "aatVerifiedCount": aat_verified,
            "aatSource": "https://data.getty.edu/vocab/sparql (CC0)",
        },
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
    with open(BUNDLE_JSON, "wb") as f:
        f.write(raw_bytes)
    with gzip.open(BUNDLE_GZ, "wb", compresslevel=9) as f:
        f.write(raw_bytes)

    print(f"\nDONE!")
    print(f"  CSV:       {CSV_PATH} ({os.path.getsize(CSV_PATH) / (1024*1024):.2f} MB)")
    print(f"  JSON:      {BUNDLE_JSON} ({len(raw_bytes) / (1024*1024):.2f} MB)")
    print(f"  GZIP:      {BUNDLE_GZ} ({os.path.getsize(BUNDLE_GZ) / 1024:.1f} KB)")
    print(f"  Canonical: {len(places_list)} | Raw strings: {len(raw_list):,} | AAT verified: {aat_verified}/{len(places_list)}")

    if unmapped_canon:
        print(f"\nNewly discovered canonical labels NOT yet in aat_mapping.json ({len(unmapped_canon)}):")
        for k, v in unmapped_canon.most_common(40):
            print(f"  {v:5d}  {k}")


if __name__ == "__main__":
    main()
