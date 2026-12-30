#!/usr/bin/env python3
"""
Resolve LA County Coroner canonical death-location types to Getty AAT concepts
using the live CC0 Getty Vocabularies SPARQL + Linked Art JSON APIs.
Every AAT ID, preferred label, and parent hierarchy stored is verified live.

Note: If canonical place categories are added, removed, renamed, merged, split,
or re-ranked, reconcile assets/place_atlas.jpg (the About tab 73-place specimen
atlas plate), its caption/alt text in index.html, and README.md to match.
"""
import csv
import json
import os
import time
import urllib.request

DATA_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")
BUNDLE_PATH = os.path.join(DATA_DIR, "cases_bundle.json")
CSV_PATH = os.path.join(DATA_DIR, "la_coroner_locations.csv")
AAT_CACHE_PATH = os.path.join(DATA_DIR, "aat_mapping.json")
SPARQL_URL = "https://data.getty.edu/vocab/sparql"

# Candidate exact AAT English terms for each canonical site type (ordered by specificity)
CANONICAL_TO_AAT_TERMS = {
    "Residence / Home / Apt": ["dwellings", "residences", "houses"],
    "Hospital / Medical Center": ["hospitals", "medical centers"],
    "Vehicle / RV / Auto": ["motor vehicles", "vehicles", "automobiles"],
    "Sidewalk / Walkway / Bench": ["sidewalks", "walkways"],
    "Street / Roadway": ["streets", "roads"],
    "Freeway / Highway / Ramp": ["freeways", "expressways", "highways"],
    "Parking Lot / Structure": ["parking lots", "parking structures"],
    "Nursing / Hospice / Care Service": ["nursing homes", "hospices", "health care facilities"],
    "Motel": ["motels"],
    "Store / Office / Business": ["commercial buildings", "stores", "office buildings"],
    "Alley": ["alleys"],
    "Yard / Lawn / Courtyard": ["yards (spaces)", "courtyards", "backyards"],
    "Hotel / Airbnb / Lodging": ["hotels", "lodging"],
    "Rail / Metro / Tracks": ["railroads", "subway stations", "railroad tracks"],
    "Park / Recreation / Range": ["parks (recreation areas)", "recreation areas"],
    "ER / Trauma / Clinic": ["emergency rooms", "clinics"],
    "Rehab / Detox / Treatment": ["rehabilitation centers", "clinics"],
    "Intersection / Crosswalk": ["intersections", "crosswalks"],
    "Garage": ["garages", "private garages"],
    "Encampment / Tent": ["encampments", "tents"],
    "Hillside / Embankment": ["hillsides", "embankments"],
    "Jail / Police / Custody": ["jails", "prisons", "police stations"],
    "Driveway / Carport": ["driveways", "carports"],
    "Shelter / SRO / Transitional": ["homeless shelters", "shelters", "boardinghouses"],
    "ICU / Critical Care": ["intensive care units", "hospital rooms"],
    "Field / Brush / Greenbelt": ["fields", "open spaces"],
    "Bus / Bus Stop": ["bus stops", "buses"],
    "River / Riverbed": ["rivers", "riverbeds"],
    "Trail / Unpaved Path": ["trails", "paths"],
    "Vacant / Abandoned / Dirt Lot": ["vacant lots", "abandoned buildings"],
    "Restroom / Shower / Sauna": ["public restrooms", "restrooms", "bathrooms"],
    "Bar / Restaurant / Cafe": ["restaurants", "bars (commercial spaces)"],
    "Beach / Shoreline": ["beaches", "shorelines"],
    "Hallway / Stairs / Lobby": ["hallways", "lobbies", "staircases"],
    "Mountain / Cliff / Steep Terrain": ["mountains", "cliffs"],
    "Pool / Hot Tub": ["swimming pools", "hot tubs"],
    "Aqueduct / Lake / Canal": ["aqueducts", "canals", "lakes"],
    "Ship / Boat / Vessel": ["ships", "boats", "watercraft"],
    "Ambulance / En Route": ["ambulances", "emergency vehicles"],
    "Flood Channel / Wash / Drain": ["drainage channels", "channels", "culverts"],
    "Industrial / Workplace / Shop": ["industrial buildings", "factories", "workshops"],
    "Ocean / Open Water": ["oceans", "open water"],
    "Warehouse / Storage / Shed": ["warehouses", "storage facilities", "sheds"],
    "Airport / Aircraft / Cargo": ["airports", "aircraft"],
    "Bridge / Tunnel": ["bridges", "tunnels"],
    "Construction Site": ["construction sites"],
    "School / Campus": ["schools", "campuses"],
    "Place of Worship": ["churches", "places of worship"],
    "Cemetery / Morgue / Forensic": ["cemeteries", "morgues", "mortuaries"],
    "Vegetation / Tree / Planter": ["trees", "shrubs", "planters"],
    "Infrastructure / Rooftop / Utility": ["roofs", "utility buildings", "infrastructure"],
    "Junkyard / Tow Yard / Bin": ["junkyards", "dumpsters", "waste disposal sites"],
    "Civic / Courthouse / Govt": ["courthouses", "city halls", "government buildings"],
    "Harbor / Marina / Dock": ["harbors", "marinas", "docks"],
    "Cabin / Basement / ADU / Ranch": ["cabins", "basements", "ranches"],
    "Gas Station": ["service stations", "gas stations"],
    "Culture / Museum / Historic": ["museums", "cultural centers", "historic sites"],
    "Canyon / Ravine": ["canyons", "ravines"],
    "Pier / Jetty": ["piers", "jetties"],
    "General / Unspecified": [],
    "Unspecified / Blank": [],
}


def sparql_lookup_batch(terms):
    """Find AAT concepts matching exact labels via Getty's CC0 SPARQL endpoint."""
    if not terms:
        return {}
    values = " ".join(json.dumps(t.lower()) for t in terms)
    query = f"""
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT ?s ?lbl WHERE {{
  VALUES ?lbl {{ {values} }}
  ?s rdfs:label ?lbl .
  FILTER(STRSTARTS(STR(?s), "http://vocab.getty.edu/aat/300"))
}} LIMIT 400
"""
    req = urllib.request.Request(
        SPARQL_URL,
        data=query.encode("utf-8"),
        headers={
            "Content-Type": "application/sparql-query",
            "Accept": "application/sparql-results+json",
            "User-Agent": "LA-Coroner-Location-Explorer/1.0",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=25) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    found = {}
    for row in data.get("results", {}).get("bindings", []):
        uri = row["s"]["value"]
        lbl = row["lbl"]["value"].strip().lower()
        aid = uri.rsplit("/", 1)[-1]
        if not aid.isdigit():
            continue
        found.setdefault(lbl, []).append(aid)
    # Prefer deduplicated sorted IDs
    for k in found:
        found[k] = sorted(set(found[k]), key=lambda x: int(x))
    return found


def fetch_aat_record(aid):
    """Fetch Linked Art JSON record from vocab.getty.edu for exact prefLabel, broader chain, and scope note."""
    url = f"https://vocab.getty.edu/aat/{aid}.json"
    req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": "LA-Coroner-Location-Explorer/1.0"})
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read().decode("utf-8"))


def extract_pref_broader(rec):
    for b in rec.get("broader", []):
        for cl in b.get("classified_as", []):
            if cl.get("_label") == "preferred parent":
                bid = b["id"].rsplit("/", 1)[-1]
                return b.get("_label"), bid
    if rec.get("broader"):
        b = rec["broader"][0]
        return b.get("_label"), b["id"].rsplit("/", 1)[-1]
    return None, None


def extract_scope_note(rec):
    for ref in rec.get("referred_to_by", []):
        for cl in ref.get("classified_as", []):
            if "scope note" in (cl.get("_label") or "").lower():
                content = ref.get("content")
                if content and len(content) > 15:
                    return content[:260] + ("…" if len(content) > 260 else "")
    return None


def main():
    bundle = json.load(open(BUNDLE_PATH, encoding="utf-8"))
    places = bundle["places"]

    # Gather all unique candidate search terms
    all_terms = sorted({t for p in places for t in CANONICAL_TO_AAT_TERMS.get(p, [])})
    print(f"Querying Getty CC0 SPARQL for {len(all_terms)} candidate AAT terms across {len(places)} canonical places ...")

    # Query in small batches to keep SPARQL snappy
    term_hits = {}
    batch_size = 35
    for i in range(0, len(all_terms), batch_size):
        chunk = all_terms[i : i + batch_size]
        hits = sparql_lookup_batch(chunk)
        term_hits.update(hits)
        print(f"  batch {i // batch_size + 1}: matched {len(hits)}/{len(chunk)} terms")
        time.sleep(0.2)

    # Cache fetched Linked Art records so we don't fetch parents repeatedly
    rec_cache = {}

    def get_rec(aid):
        if aid not in rec_cache:
            try:
                rec_cache[aid] = fetch_aat_record(aid)
                time.sleep(0.05)
            except Exception as e:
                print(f"  [WARN] fetch AAT {aid}: {e}")
                rec_cache[aid] = None
        return rec_cache[aid]

    def build_chain(aid, max_depth=4):
        chain = []
        cur = aid
        seen = set()
        for _ in range(max_depth):
            if not cur or cur in seen:
                break
            seen.add(cur)
            rec = get_rec(cur)
            if not rec:
                break
            lbl = rec.get("_label") or ""
            chain.append(lbl)
            plbl, pid = extract_pref_broader(rec)
            if not pid or pid == "300264092" or "Facet" in (plbl or ""):
                if plbl:
                    chain.append(plbl)
                break
            cur = pid
        return list(reversed(chain))

    def score_candidate(aid, target_term):
        rec = get_rec(aid)
        if not rec:
            return (-999, None)
        lbl = (rec.get("_label") or "").lower()
        # Check if deprecated / guide term
        if lbl.startswith("<"):
            return (-500, rec)
        score = 0
        if lbl == target_term.lower():
            score += 50
        elif target_term.lower() in lbl:
            score += 20
        plbl, _ = extract_pref_broader(rec)
        pl = (plbl or "").lower()
        # Prefer Built Environment / Objects / Spaces / Structures / Vehicles over Materials/Colors/Activities
        if any(k in pl for k in ("building", "space", "road", "structure", "site", "area", "place", "room", "facilit", "vehic", "vessel", "water", "land", "form", "housing", "lodg", "care", "institution", "shelter", "transport", "feature", "body", "park", "street", "walk", "passage", "lot", "ground")):
            score += 30
        if any(k in pl for k in ("material", "color", "activity", "process", "people", "agent", "style", "period", "document", "image", "weapon", "textile", "music")):
            score -= 40
        if extract_scope_note(rec):
            score += 8
        return (score, rec)

    mapping = {}
    matched_count = 0
    for place in places:
        candidates = CANONICAL_TO_AAT_TERMS.get(place, [])
        if not candidates:
            mapping[place] = {
                "aatId": None,
                "aatLabel": None,
                "aatUri": None,
                "hierarchy": [],
                "scopeNote": None,
                "status": "unmapped",
            }
            continue

        best = None
        for term in candidates:
            ids = term_hits.get(term.lower(), [])
            for aid in ids[:5]:
                sc, rec = score_candidate(aid, term)
                if rec and (best is None or sc > best[0]):
                    best = (sc, aid, rec, term)
            if best and best[0] >= 75:
                break

        if best and best[0] > -100:
            sc, aid, rec, term = best
            chain = build_chain(aid, max_depth=4)
            note = extract_scope_note(rec)
            mapping[place] = {
                "aatId": aid,
                "aatLabel": rec.get("_label"),
                "aatUri": f"https://vocab.getty.edu/aat/{aid}",
                "hierarchy": chain,
                "scopeNote": note,
                "status": "verified",
            }
            matched_count += 1
            print(f"  [OK] {place:36s} -> aat:{aid} ({rec.get('_label')}) | {' > '.join(chain[-3:])}")
        else:
            mapping[place] = {
                "aatId": None,
                "aatLabel": None,
                "aatUri": None,
                "hierarchy": [],
                "scopeNote": None,
                "status": "unmapped",
            }
            print(f"  [--] {place:36s} -> NO MATCH (tried {candidates})")

    print(f"\nVerified Getty AAT matches: {matched_count}/{len(places)} canonical site types!")

    with open(AAT_CACHE_PATH, "w", encoding="utf-8") as f:
        json.dump(mapping, f, indent=2)

    # Attach to cases_bundle.json
    bundle["aat"] = mapping
    bundle["meta"]["aatVerifiedCount"] = matched_count
    bundle["meta"]["aatSource"] = "https://data.getty.edu/vocab/sparql (CC0)"
    with open(BUNDLE_PATH, "w", encoding="utf-8") as f:
        json.dump(bundle, f, separators=(",", ":"))

    # Enrich CSV with Getty AAT columns
    rows_csv = []
    with open(CSV_PATH, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        fields = list(reader.fieldnames)
        for extra in ("aat_id", "aat_label", "aat_hierarchy"):
            if extra not in fields:
                fields.append(extra)
        for row in reader:
            info = mapping.get(row["place_canonical"], {})
            row["aat_id"] = f"aat:{info['aatId']}" if info.get("aatId") else ""
            row["aat_label"] = info.get("aatLabel") or ""
            row["aat_hierarchy"] = " > ".join(info.get("hierarchy") or [])
            rows_csv.append(row)

    with open(CSV_PATH, "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(rows_csv)

    print(f"Updated {BUNDLE_PATH} ({os.path.getsize(BUNDLE_PATH)/1024:.1f} KB) and {CSV_PATH}")


if __name__ == "__main__":
    main()
