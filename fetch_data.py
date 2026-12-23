#!/usr/bin/env python3
"""
Respectful fetcher & normalizer for LA County Medical Examiner public records.
Source: https://me.lacounty.gov/case-search/ (public WP REST API)

Privacy: First and last names are stripped immediately upon receipt and NEVER saved.
Only CaseNum, Age, DeathDate, DeathPlace (raw + normalized), and optional caseDetail
metadata (Mode, Gender, Race, CauseA, CaseStatus) are retained.
"""

import csv
import json
import os
import re
import time
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime

BASE_URL = "https://me.lacounty.gov/wp-json/caseSearch/v1"
DATA_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")
os.makedirs(DATA_DIR, exist_ok=True)

HEADERS = {
    "User-Agent": "LA-Coroner-Location-Explorer/1.0 (civic data visualization research)",
    "Accept": "application/json",
}

# Contiguous recent 12 pages (~12,000 cases: late 2025 -> Dec 2026)
# Plus 6 historical snapshot pages across the 185k archive (~2000 -> 2024)
DEFAULT_PAGES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 25, 45, 70, 100, 135, 170]
PAGE_SIZE = 1000
RECENT_PAGES = set(range(1, 13))


def fetch_json(url, retries=2, pause=0.5):
    req = urllib.request.Request(url, headers=HEADERS)
    for attempt in range(retries + 1):
        try:
            with urllib.request.urlopen(req, timeout=25) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception as e:
            if attempt == retries:
                print(f"  [WARN] Failed {url}: {e}")
                return None
            time.sleep(pause * (attempt + 2))
    return None


def parse_age(val):
    if val is None:
        return None
    s = str(val).strip()
    if not s or s.lower() in ("null", "none", "unknown", "unk", "n/a"):
        return None
    m = re.match(r"^(\d+)", s)
    if m:
        age = int(m.group(1))
        if 0 <= age <= 125:
            return age
    return None


def parse_age_from_string(age_str, age_val):
    if age_str:
        s = str(age_str).strip().lower()
        if any(u in s for u in ("month", "mo", "week", "wk", "day", "hour", "hr", "minute", "fetal", "stillborn", "newborn")):
            return 0
    return parse_age(age_val) if age_val is not None else parse_age(age_str)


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


# Smart canonicalization rules mapping messy free-text investigator entries
# to clean, inspectable location types AND macro urban zones.
CANONICAL_RULES = [
    # Water & vessels (check before street/residence!)
    (r"\b(CRUISE SHIP|SHIP|BOAT|VESSEL|YACHT|BARGE|FERRY|SAILBOAT)\b", "Ship / Boat / Vessel", "Water & Wild"),
    (r"\b(OCEAN|SEA\b|SURF|PACIFIC|WATER|OFFSHORE)\b", "Ocean / Open Water", "Water & Wild"),
    (r"\b(BEACH|COVE|SHORELINE|TIDE)\b", "Beach / Shoreline", "Water & Wild"),
    (r"\b(PIER|WHARF|JETTY|BREAKWATER)\b", "Pier / Jetty", "Water & Wild"),
    (r"\b(HARBOR|MARINA|DOCK|PORT\b)\b", "Harbor / Marina / Dock", "Water & Wild"),
    (r"\b(L\.?A\.?\s*RIVER|LOS ANGELES RIVER|RIVERBED|RIVER\b|SAN GABRIEL RIVER)\b", "River / Riverbed", "Water & Wild"),
    (r"\b(AQUEDUCT|CANAL|RESERVOIR|LAKE|POND|DAM\b|CREEK|STREAM|WATERFALL|LAGOON)\b", "Aqueduct / Lake / Canal", "Water & Wild"),
    (r"\b(FLOOD\s*CONTROL|CHANNEL|WASH\b|STORM\s*DRAIN|DRAINAGE|CULVERT|SEWER)\b", "Flood Channel / Wash / Drain", "Water & Wild"),
    (r"\b(SWIMMING\s*POOL|POOL\b|HOT\s*TUB|JACUZZI|SPA\b|BATHTUB)\b", "Pool / Hot Tub", "Residential"),

    # Wild / terrain
    (r"\b(MOUNTAIN|MT\.?\b|PEAK|SUMMIT|RIDGE|CLIFF|LEDGE|BLUFF)\b", "Mountain / Cliff", "Water & Wild"),
    (r"\b(CANYON|GORGE|RAVINE|GULLY)\b", "Canyon / Ravine", "Water & Wild"),
    (r"\b(HILLSIDE|HILL\b|SLOPE|EMBANKMENT)\b", "Hillside / Embankment", "Water & Wild"),
    (r"\b(TRAIL|HIKE|HIKING|DIRT\s*PATH|PATHWAY|BIKE\s*PATH)\b", "Trail / Path", "Water & Wild"),
    (r"\b(DESERT|OPEN\s*FIELD|FIELD\b|MEADOW|BRUSH|FOREST|WOODS|DESERTED|WILDERNESS|RURAL)\b", "Field / Brush / Desert", "Water & Wild"),

    # Custody / shelter / institution
    (r"\b(JAIL|PRISON|CORRECTIONAL|DETENTION|CUSTODY|LOCKUP|INMATE|CELL\b)\b", "Jail / Custody", "Custodial & Shelter"),
    (r"\b(HOMELESS\s*SHELTER|SHELTER|MISSION\b|RESCUE\s*MISSION|SRO\b|INTERIM\s*HOUSING|BRIDGE\s*HOME|TINY\s*HOME)\b", "Shelter / SRO / Interim", "Custodial & Shelter"),
    (r"\b(ENCAMPMENT|TENT\b|HOMELESS|TRANSIENT)\b", "Encampment / Tent", "Custodial & Shelter"),
    (r"\b(REHAB|DETOX|RECOVERY|SOBER\s*LIVING|TREATMENT\s*FACIL|GROUP\s*HOME|BOARD\s*AND\s*CARE)\b", "Rehab / Detox / Group Home", "Medical / Care"),

    # Medical
    (r"\b(AMBULANCE|PARAMEDIC|EMS\b|RESCUE\b|EN\s*ROUTE)\b", "Ambulance / En Route", "Medical / Care"),
    (r"\b(BURN\s*ICU|ICU\b|NICU|PICU|CCU|INTENSIVE\s*CARE)\b", "ICU / Critical Care", "Medical / Care"),
    (r"\b(EMERGENCY\s*ROOM|\bER\b|\bED\b|TRAUMA\s*CENTER|URGENT\s*CARE)\b", "Emergency Room (ER)", "Medical / Care"),
    (r"\b(HOSPICE|SKILLED\s*NURSING|CONVALESCENT|NURSING\s*HOME|ASSISTED\s*LIVING|CARE\s*FACILITY|SNF|EXTENDED\s*CARE|BOARD\s*&\s*CARE)\b", "Nursing / Hospice / Care", "Medical / Care"),
    (r"\b(HOSPITAL|MEDICAL\s*CENTER|MED\s*CTR|CLINIC|KAISER|CEDARS|UCLA|USC|INFIRMARY|KAISER\s*PERM)\b", "Hospital / Medical Center", "Medical / Care"),

    # Transit & Roads
    (r"\b(AIRPORT|AIRCRAFT|AIRPLANE|HELICOPTER|RUNWAY|HANGAR|IN\s*FLIGHT)\b", "Airport / Aircraft", "Street & Transit"),
    (r"\b(RAILROAD|RAILWAY|TRAIN\s*TRACK|TRAIN\b|METRO\b|SUBWAY|LIGHT\s*RAIL|AMTRAK|METROLINK|STATION|PLATFORM)\b", "Rail / Metro / Tracks", "Street & Transit"),
    (r"\b(BUS\s*STOP|BUS\s*BENCH|BUS\b|TRANSIT)\b", "Bus / Bus Stop", "Street & Transit"),
    (r"\b(FREEWAY|HIGHWAY|HWY|INTERSTATE|OVERPASS|UNDERPASS|ON[\s-]?RAMP|OFF[\s-]?RAMP|EXPY|EXPRESSWAY|I-\d+|SR-\d+|US-\d+)\b", "Freeway / Highway / Ramp", "Street & Transit"),
    (r"\b(BRIDGE|VIADUCT|TUNNEL)\b", "Bridge / Tunnel", "Street & Transit"),
    (r"\b(INTERSECTION|CROSSWALK)\b", "Intersection / Crosswalk", "Street & Transit"),
    (r"\b(SIDEWALK|CURB|WALKWAY|PROMENADE|BOARDWALK|PLAZA)\b", "Sidewalk / Walkway", "Street & Transit"),
    (r"\b(ALLEY|ALLEYWAY)\b", "Alley", "Street & Transit"),
    (r"\b(VEHICLE|AUTO\b|CAR\b|TRUCK|VAN\b|SUV|RV\b|MOTORHOME|CAMPER|TRAILER|SEDAN|MOTORCYCLE|SCOOTER)\b", "Vehicle / RV / Auto", "Street & Transit"),
    (r"\b(PARKING\s*LOT|PARKING\s*STRUCT|PARKING\s*GARAGE|PARKING)\b", "Parking Lot / Structure", "Street & Transit"),
    (r"\b(DRIVEWAY|CARPORT)\b", "Driveway / Carport", "Residential"),
    (r"\b(GAS\s*STATION|SERVICE\s*STATION|ARCO|SHELL|CHEVRON|76\b)\b", "Gas Station", "Public & Commercial"),
    (r"\b(PUBLIC\s*STREET|SIDE\s*STREET|STREET|ROADWAY|ROAD\b|BOULEVARD|BLVD|AVENUE|AVE\b|LANE\b)\b", "Street / Roadway", "Street & Transit"),

    # Industrial, Vacant, Construction
    (r"\b(ABANDONED|VACANT\s*BUILD|VACANT\s*LOT|VACANT|DERELICT|EMPTY\s*LOT)\b", "Vacant / Abandoned Site", "Industrial & Vacant"),
    (r"\b(CONSTRUCTION|SCAFFOLD|JOB\s*SITE|TRENCH)\b", "Construction Site", "Industrial & Vacant"),
    (r"\b(WAREHOUSE|FACTORY|PLANT\b|REFINERY|INDUSTRIAL|MILL\b|AUTO\s*REPAIR|SHOP\b|CAR\s*WASH|WORKPLACE|YARD\b|DUMPSTER|TRASH|LANDFILL|SCRAP|RECYCLING)\b", "Industrial / Yard / Utility", "Industrial & Vacant"),
    (r"\b(POWER|SUBSTATION|TOWER|MANHOLE|UNDERGROUND|VAULT|ROOF|ROOFTOP)\b", "Infrastructure / Rooftop", "Industrial & Vacant"),

    # Lodging
    (r"\b(MOTEL|MOTOR\s*INN|ECONO\s*LODGE|SUPER\s*8|TRAVELODGE|DAYS\s*INN)\b", "Motel", "Public & Commercial"),
    (r"\b(HOTEL|INN\b|SUITES|RESORT|MARRIOTT|HILTON|HYATT|HOLIDAY\s*INN|BEST\s*WESTERN|SHERATON|WESTIN|AIRBNB|LODG)\b", "Hotel / Lodging", "Public & Commercial"),

    # Public & Commercial
    (r"\b(PARK\b|PLAYGROUND|PICNIC|GOLF|STADIUM|ARENA|ATHLETIC|GYM|YMCA|COURT\b|SKATE|REC\s*CENTER)\b", "Park / Recreation", "Public & Commercial"),
    (r"\b(CEMETERY|GRAVEYARD|MORTUARY|MEMORIAL\s*PARK|CREMATORY)\b", "Cemetery / Mortuary", "Other / Rare"),
    (r"\b(CHURCH|TEMPLE|MOSQUE|SYNAGOGUE|CHAPEL|WORSHIP|CATHEDRAL|PARISH)\b", "Place of Worship", "Public & Commercial"),
    (r"\b(SCHOOL|UNIVERSITY|COLLEGE|CAMPUS|HIGH\s*SCHOOL|ELEMENTARY|DORM|CLASSROOM)\b", "School / Campus", "Public & Commercial"),
    (r"\b(MUSEUM|THEATER|THEATRE|CINEMA|LIBRARY|GALLERY|CONCERT|VENUE|CASINO|AMUSEMENT|DISNEY|UNIVERSAL|ZOO)\b", "Culture / Museum / Venue", "Public & Commercial"),
    (r"\b(BAR\b|NIGHTCLUB|CLUB\b|LOUNGE|TAVERN|PUB\b|RESTAURANT|CAFE|COFFEE|DINER|BAKERY|FAST\s*FOOD|MCDONALD|STARBUCKS|TACO|PIZZA)\b", "Bar / Restaurant / Cafe", "Public & Commercial"),
    (r"\b(MALL|STORE|MARKET|GROCERY|SUPERMARKET|WALMART|TARGET|COSTCO|SHOPPING|RETAIL|DEALERSHIP|PHARMACY|BANK|LAUNDROMAT|SALON|SPA\b|OFFICE|BUSINESS|COMPANY|BUILDING|COMMERCIAL)\b", "Store / Office / Business", "Public & Commercial"),
    (r"\b(RESTROOM|BATHROOM)\b", "Restroom / Bathroom", "Public & Commercial"),

    # Residential (broadest catch for homes/apts — put after more specific hits!)
    (r"\b(BACKYARD|FRONT\s*YARD|FRONT\s*LAWN|REAR\s*YARD|YARD\s*OF|PATIO|PORCH|BALCONY|COURTYARD)\b", "Yard / Patio / Courtyard", "Residential"),
    (r"\b(GARAGE)\b", "Garage", "Residential"),
    (r"\b(HALLWAY|STAIRWELL|ELEVATOR|LOBBY|FOYER)\b", "Hallway / Lobby / Stairs", "Residential"),
    (r"\b(PRIVATE\s*RESIDENCE|RESIDENCE|HOME\b|HOUSE|APARTMENT|APT\b|CONDO|DUPLEX|TOWNHOUSE|BUNGALOW|UNIT\b|BEDROOM|LIVING\s*ROOM|KITCHEN|DWELLING|RESIDENTIAL|ROOM\b)\b", "Residence / Home / Apt", "Residential"),

    # Generic / unspecified
    (r"\b(GENERAL|OTHER|UNKNOWN|UNK\b|UNSPECIFIED|N/A|NONE|MISC|OUTSIDE|PUBLIC|SCENE|PENDING|MULTIPLE)\b", "General / Unspecified", "Other / Rare"),
]

COMPILED_RULES = [(re.compile(pat, re.I), canon, zone) for pat, canon, zone in CANONICAL_RULES]


def normalize_place(raw):
    if not raw or not str(raw).strip():
        return ("Unspecified / Blank", "Unspecified / Blank", "Other / Rare")
    s = re.sub(r"\s+", " ", str(raw).strip())
    clean_raw = s.rstrip(".").strip()
    upper = clean_raw.upper()

    for pat, canon, zone in COMPILED_RULES:
        if pat.search(clean_raw):
            return (upper, canon, zone)

    # Preserve genuine novel free-text places in Title Case!
    return (upper, clean_raw.title(), "Other / Rare")


def simplify_cause(cause):
    if not cause:
        return "Pending"
    s = str(cause).strip().upper()
    if not s or s in ("NONE", "N/A", "PENDING"):
        return "Pending"
    if s == "DEFERRED":
        return "Deferred"
    if "UNDETERMINED" in s:
        return "Undetermined"
    if any(k in s for k in ("GUNSHOT", "FIREARM", "SHOT")):
        return "Gunshot Wound"
    if any(k in s for k in ("STAB", "SHARP FORCE", "INCISED", "CUTTING")):
        return "Sharp Force / Stab"
    if any(k in s for k in ("BLAST", "EXPLOS")):
        return "Blast / Explosion"
    if any(k in s for k in ("BLUNT", "TRAUMA", "HEAD INJURY", "CRUSH", "COLLISION", "PEDESTRIAN", "AUTO", "MOTORCYCLE", "FALL")):
        return "Blunt Force / Traffic"
    if any(k in s for k in ("FENTANYL", "METHAMPHETAMINE", "HEROIN", "COCAINE", "OPIOID", "DRUG", "TOXIC", "OVERDOSE", "ALCOHOL", "ETHANOL", "INTOXICAT", "MITRAGYNINE", "OLANZAPINE", "BUPROPION", "TEMAZEPAM", "CLONAZEPAM", "EFFECTS OF")):
        return "Drug / Alcohol Toxicity"
    if any(k in s for k in ("HANGING", "STRANGUL", "ASPHYX", "SUFFOCAT", "LIGATURE")):
        return "Asphyxia / Hanging"
    if any(k in s for k in ("DROWN", "SUBMERS", "IMMERS")):
        return "Drowning"
    if any(k in s for k in ("BURN", "FIRE", "SMOKE", "CARBON MONOXIDE", "THERMAL")):
        return "Fire / Thermal / CO"
    if any(k in s for k in ("HYPERTHERMIA", "HYPOTHERMIA", "HEAT", "COLD EXPOSURE", "ENVIRONMENTAL")):
        return "Environmental / Thermal"
    if any(k in s for k in ("HEART", "CARDIAC", "CARDIO", "CORONARY", "ATHEROSCLER", "HYPERTENS", "MYOCARD", "AORTIC", "GREAT VESSELS")):
        return "Cardiovascular Disease"
    if any(k in s for k in ("CANCER", "CARCINOMA", "SARCOMA", "NEOPLASM", "LEUKEMIA", "METASTATIC")):
        return "Cancer / Neoplasm"
    if any(k in s for k in ("INTRAUTERINE", "FETAL", "PLACENTAL", "NEONATAL", "OBSTETRIC")):
        return "Perinatal / Obstetric"
    if any(k in s for k in ("PNEUMONIA", "COVID", "SEPSIS", "INFECTION", "CIRRHOSIS", "LIVER", "DIABETES", "STROKE", "HEMORRHAGE", "PULMONARY", "RENAL", "PANCREATITIS", "APPENDICITIS", "PARKINSON", "OBESITY", "ENCEPHALOPATHY")):
        return "Other Natural Disease"
    return "Other Specified Cause"


def main():
    print(f"Fetching {len(DEFAULT_PAGES)} pages x {PAGE_SIZE} records from me.lacounty.gov ...")
    records = []
    seen_case_nums = set()
    total_archive_records = 0

    for idx, page in enumerate(DEFAULT_PAGES, 1):
        params = {
            "pageNumber": page,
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
        print(f"  [{idx:2d}/{len(DEFAULT_PAGES)}] page={page} ...", end=" ", flush=True)
        data = fetch_json(url)
        if not data or "cases" not in data:
            print("FAILED")
            continue

        total_archive_records = int(data.get("totalRecords", total_archive_records))
        cohort = "recent" if page in RECENT_PAGES else "archive"
        added = 0
        for c in data["cases"]:
            case_num = str(c.get("CaseNum") or "").strip()
            if not case_num or case_num in seen_case_nums:
                continue
            seen_case_nums.add(case_num)

            dt = parse_date(c.get("DeathDate"))
            age = parse_age_from_string(c.get("AgeString"), c.get("Age"))
            raw_place = (c.get("DeathPlace") or "").strip()
            raw_upper, canon, zone = normalize_place(raw_place)

            # NEVER store NameFirst / NameLast!
            records.append({
                "id": case_num,
                "age": age,
                "date": dt.strftime("%Y-%m-%d") if dt else None,
                "year": dt.year if dt else None,
                "month": dt.month if dt else None,
                "rawPlace": raw_place if raw_place else "(blank)",
                "rawKey": raw_upper,
                "place": canon,
                "zone": zone,
                "cohort": cohort,
            })
            added += 1

        first_d = data["cases"][0].get("DeathDate") if data["cases"] else "?"
        last_d = data["cases"][-1].get("DeathDate") if data["cases"] else "?"
        print(f"+{added} ({last_d} .. {first_d})")
        time.sleep(0.35)

    print(f"\nCollected {len(records)} unique anonymized cases (archive total: {total_archive_records}).")

    # Compute counts for raw and canonical places to pick enrichment targets
    canon_counts = Counter(r["place"] for r in records)
    raw_counts = Counter(r["rawKey"] for r in records)

    # Pick ~180 cases for respectful caseDetail enrichment:
    # - Up to 70 rare/singular canonical OR rare raw entries (1 case each!)
    # - Up to 16 cases each from the top 7 canonical categories (evenly sampled by date)
    enrich_ids = []
    enrich_set = set()

    rare_candidates = [
        r for r in records
        if (canon_counts[r["place"]] <= 5 or raw_counts[r["rawKey"]] == 1)
        and r["rawKey"] not in ("GENERAL", "UNSPECIFIED / BLANK")
    ]
    # Prefer Water & Wild, Industrial & Vacant, Other / Rare, Custodial & Shelter first
    priority_zones = {"Water & Wild": 0, "Industrial & Vacant": 1, "Other / Rare": 2, "Custodial & Shelter": 3, "Street & Transit": 4}
    rare_candidates.sort(key=lambda r: (canon_counts[r["place"]], priority_zones.get(r["zone"], 9), r["id"]))
    seen_rare_place = set()
    for r in rare_candidates:
        if r["place"] in seen_rare_place and len(enrich_ids) < 60:
            continue
        if r["id"] not in enrich_set:
            enrich_ids.append(r["id"])
            enrich_set.add(r["id"])
            seen_rare_place.add(r["place"])
        if len(enrich_ids) >= 72:
            break

    top_places = [p for p, _ in canon_counts.most_common(12) if p not in ("General / Unspecified", "Unspecified / Blank")][:8]
    for tp in top_places:
        pool = [r for r in records if r["place"] == tp and r["id"] not in enrich_set]
        # Prefer recent records that are more likely to have finalized or rich details, spread out
        step = max(1, len(pool) // 16)
        picked = pool[::step][:16]
        for r in picked:
            enrich_ids.append(r["id"])
            enrich_set.add(r["id"])

    print(f"\nEnriching {len(enrich_ids)} targeted cases via caseDetail (for real Mode, Gender, Race, Cause) ...")
    enriched_map = {}
    for i, cid in enumerate(enrich_ids, 1):
        url = f"{BASE_URL}/caseDetail?caseNum={urllib.parse.quote(cid)}"
        d = fetch_json(url, retries=1, pause=0.3)
        if d and d.get("caseDetail"):
            det = d["caseDetail"][0]
            mode = (det.get("Mode") or "").strip().upper() or "PENDING"
            if mode in ("", "NULL", "NONE"):
                mode = "PENDING"
            gender = (det.get("Gender") or "").strip().title() or "Unknown"
            race = (det.get("Race") or "").strip() or "Unknown"
            cause_a = (det.get("CauseA") or "").strip() or None
            status = (det.get("CaseStatus") or "").strip() or None
            enriched_map[cid] = {
                "mode": mode,
                "gender": gender,
                "race": race,
                "cause": simplify_cause(cause_a),
                "causeRaw": cause_a[:160] if cause_a else None,
                "status": status,
            }
        if i % 25 == 0 or i == len(enrich_ids):
            print(f"  enriched {i}/{len(enrich_ids)} (ok={len(enriched_map)})", flush=True)
        time.sleep(0.12)

    # Attach enrichment to records (still NO names!)
    for r in records:
        det = enriched_map.get(r["id"])
        if det:
            r["mode"] = det["mode"]
            r["gender"] = det["gender"]
            r["race"] = det["race"]
            r["cause"] = det["cause"]
            r["causeRaw"] = det["causeRaw"]
            r["enriched"] = True
        else:
            r["enriched"] = False

    # Write discrete CSV dataset for user
    csv_path = os.path.join(DATA_DIR, "la_coroner_locations.csv")
    fieldnames = ["case_num", "death_date", "year", "month", "age", "cohort", "place_canonical", "place_raw", "zone", "mode", "gender", "race", "cause_category", "cause_raw"]
    with open(csv_path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=fieldnames)
        w.writeheader()
        for r in records:
            w.writerow({
                "case_num": r["id"],
                "death_date": r["date"] or "",
                "year": r["year"] or "",
                "month": r["month"] or "",
                "age": r["age"] if r["age"] is not None else "",
                "cohort": r["cohort"],
                "place_canonical": r["place"],
                "place_raw": r["rawPlace"],
                "zone": r["zone"],
                "mode": r.get("mode", ""),
                "gender": r.get("gender", ""),
                "race": r.get("race", ""),
                "cause_category": r.get("cause", "") or "",
                "cause_raw": r.get("causeRaw", "") or "",
            })

    # Build compact columnar JSON bundle for fast browser rendering
    places_list = sorted(set(r["place"] for r in records))
    place_idx = {p: i for i, p in enumerate(places_list)}
    zones_list = sorted(set(r["zone"] for r in records))
    zone_idx = {z: i for i, z in enumerate(zones_list)}
    raw_list = sorted(set(r["rawPlace"] for r in records))
    raw_idx = {rp: i for i, rp in enumerate(raw_list)}

    compact_rows = []
    # Tuple: [id, age(-1 if null), year(0 if null), month(0 if null), placeIdx, zoneIdx, rawIdx, isRecent(1/0), enrichIdx(-1 if none)]
    enrich_records = []
    for r in records:
        e_idx = -1
        if r.get("enriched"):
            e_idx = len(enrich_records)
            enrich_records.append([
                r.get("mode", "PENDING"),
                r.get("gender", "Unknown"),
                r.get("race", "Unknown"),
                r.get("cause") or "Pending / Deferred",
                r.get("causeRaw") or "",
            ])
        compact_rows.append([
            r["id"],
            r["age"] if r["age"] is not None else -1,
            r["year"] or 0,
            r["month"] or 0,
            place_idx[r["place"]],
            zone_idx[r["zone"]],
            raw_idx[r["rawPlace"]],
            1 if r["cohort"] == "recent" else 0,
            e_idx,
        ])

    dates = [r["date"] for r in records if r["date"]]
    recent_dates = [r["date"] for r in records if r["date"] and r["cohort"] == "recent"]
    bundle = {
        "meta": {
            "sourceUrl": "https://me.lacounty.gov/case-search/",
            "fetchedAt": datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ"),
            "archiveTotalRecords": total_archive_records,
            "sampleCount": len(records),
            "recentCount": sum(1 for r in records if r["cohort"] == "recent"),
            "archiveSampleCount": sum(1 for r in records if r["cohort"] == "archive"),
            "enrichedCount": len(enrich_records),
            "dateMin": min(dates) if dates else "",
            "dateMax": max(dates) if dates else "",
            "recentDateMin": min(recent_dates) if recent_dates else "",
            "recentDateMax": max(recent_dates) if recent_dates else "",
            "pagesFetched": DEFAULT_PAGES,
            "uniqueCanonicalPlaces": len(places_list),
            "uniqueRawPlaces": len(raw_list),
        },
        "places": places_list,
        "zones": zones_list,
        "rawPlaces": raw_list,
        "rows": compact_rows,
        "enriched": enrich_records,
    }

    bundle_path = os.path.join(DATA_DIR, "cases_bundle.json")
    with open(bundle_path, "w", encoding="utf-8") as f:
        json.dump(bundle, f, separators=(",", ":"))

    sz_kb = os.path.getsize(bundle_path) / 1024
    csv_kb = os.path.getsize(csv_path) / 1024
    print(f"\nDone!")
    print(f"  CSV:    {csv_path} ({csv_kb:.1f} KB)")
    print(f"  Bundle: {bundle_path} ({sz_kb:.1f} KB)")
    print(f"  Canonical places: {len(places_list)} | Raw strings: {len(raw_list)} | Enriched: {len(enrich_records)}")
    print("\nTop 12 canonical places:")
    for p, n in canon_counts.most_common(12):
        print(f"  {n:6d}  {p}")
    print("\nSample rare canonical places (count == 1 or 2):")
    rare = [(p, n) for p, n in canon_counts.items() if n <= 2]
    print(f"  Total canonical places with count <= 2: {len(rare)}")
    for p, n in sorted(rare, key=lambda x: (x[1], x[0]))[:30]:
        print(f"  {n:6d}  {p}")


if __name__ == "__main__":
    main()
