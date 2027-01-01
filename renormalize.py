#!/usr/bin/env python3
"""Re-normalize canonical places/zones locally from existing CSV + JSON (no network calls).

Note: If canonical place categories are added, removed, renamed, merged, split,
or re-ranked, reconcile assets/place_atlas.jpg (the About tab 73-place specimen
atlas plate), its caption/alt text in index.html, and README.md to match.
"""
import csv
import json
import os
import re
from collections import Counter

DATA_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "data")
CSV_PATH = os.path.join(DATA_DIR, "la_coroner_locations.csv")
BUNDLE_PATH = os.path.join(DATA_DIR, "cases_bundle.json")

CANONICAL_RULES = [
    # Privacy: redacted street addresses & raw street-number addresses
    (r"^\[street address redacted\]$", "General / Unspecified", "Other / Rare"),
    (r"^\d{3,}\s+.*\b(CIR|ST|STREET|AVE|AVENUE|BLVD|RD|ROAD|DR|DRIVE|LN|LANE|WAY|CT)\b", "General / Unspecified", "Other / Rare"),

    # Grocery/retail overrides before terrain words like Ranch
    (r"\b(99\s*RANCH(?:\s*MARKET)?)\b", "Store & Office", "Public & Commercial"),

    # Specific collision overrides (must run BEFORE broad terrain/water/park rules)
    (r"\b(LONG\s*BEACH\s*MEMORIAL\s*HOSPITAL)\b", "Hospital", "Medical / Care"),
    (r"\b(PACIFIC\s+HOSP(?:ITAL)?(?:\s+OF\s+THE\s+VALLEY)?)\b", "Hospital", "Medical / Care"),
    (r"\b(LONG\s*BEACH\s*HARBOR)\b", "Harbor & Dock", "Water & Wild"),
    (r"\b(REDONDO\s*BEACH\s*PIER)\b", "Pier", "Water & Wild"),
    (r"\b(CAR\s*WASH)\b", "Industrial Site", "Industrial & Vacant"),
    (r"\b(LOADING\s*DOCK)\b", "Warehouse & Shed", "Industrial & Vacant"),
    (r"\b(GARAGE\s*PORT)\b", "Garage", "Residential"),
    (r"\b(PARK\s*(?:&|AND)\s*RIDE(?:\s*LOT)?)\b", "Parking Lot", "Street & Transit"),
    (r"\b(BUS\s*BENCH(?:\s*OR\s*PUBLIC\s*BENCH)?)\b", "Bus & Stop", "Street & Transit"),
    (r"\b(GOLF\s*(?:COURSE|FIELD|CLUB))\b", "Golf Course", "Public & Commercial"),
    (r"\b(SHOOTING\s*RANGE|FIRING\s*RANGE|GUN\s*RANGE)\b", "Shooting Range", "Public & Commercial"),
    (r"\b(AMUSEMENT\s*PARK|THEME\s*PARK|DISNEYLAND|DISNEY|UNIVERSAL\s*STUDIOS)\b", "Amusement Park", "Public & Commercial"),
    (r"\b(FITNESS\s*CLUB(?:\s*CENTER)?|GYM|YMCA|ATHLETIC|SPORTS\s*CENTER|FUTBOL\s*CLUB|SOCCER\s*FIELD)\b", "Gym & Sports", "Public & Commercial"),
    (r"\b(BOARD\s*(?:AND|&)\s*CARE)\b", "Nursing & Hospice", "Medical / Care"),
    (r"\b(COMMUNITY\s*CENTER)\b", "Civic Building", "Public & Commercial"),
    (r"\b(RESTROOM|RESTOOM|BATHROOM|BATHTUB|PORTA\s*POTTY|PORTABLE\s*TOILET|PORTABLE\s*SHOWER|SAUNA)\b", "Restroom & Bath", "Public & Commercial"),
    (r"\b(OCEAN\s*PIER)\b", "Pier", "Water & Wild"),
    (r"\b(USC\s*WRIGLEY\s*INSTITUTE)\b", "School & Campus", "Public & Commercial"),
    (r"\b(HOSPITAL\s*PARKING\s*LOT)\b", "Parking Lot", "Street & Transit"),
    (r"\b(GOVERNMENT\s*BUILDING)\b", "Civic Building", "Public & Commercial"),
    (r"\b(ABANDON\s*BUILDING)\b", "Vacant Lot", "Industrial & Vacant"),
    (r"\b(NON[\s-]?GOVERNMENTAL\s*ORGANIZATION)\b", "Store & Office", "Public & Commercial"),
    (r"\b(FIRE\s*STATION|POST\s*OFFICE|GOVERNMENT\s*OFFICE)\b", "Civic Building", "Public & Commercial"),
    (r"\b(SHERIFF\s*STATION|POLICE\s*STATION)\b", "Jail & Custody", "Custodial & Shelter"),
    (r"\b(ELECTRIC\s*VEHICLE\s*STATION)\b", "Gas Station", "Public & Commercial"),
    (r"\b(AUTO\s*(?:REPAIR|BODY)?\s*SHOP|AUTO\s*REPAIR\s*&\s*TIRE)\b", "Industrial Site", "Industrial & Vacant"),
    (r"\b(AUTO\s*SUPPLY\s*STORE|CAR\s*DEALERSHIP)\b", "Store & Office", "Public & Commercial"),
    (r"^SHOPPING\s*PLAZA$", "Store & Office", "Public & Commercial"),
    (r"^(?:APARTMENTS?|APT)\s+(?:BUILDING(?:\s+ENTRYWAY)?|LAUNDROMAT)$", "Residence", "Residential"),
    (r"\b(HOMELESS\s*(?:SHELTERS?|FACILITY|HOUSING|RECUPERATIVE[\s-]?CARE))\b", "Shelter & SRO", "Custodial & Shelter"),

    # Mobile homes & stationary trailers vs drivable RVs / semi-truck trailers
    (r"\b(TRAILER/RV|RV\s*TRAILER|TRAVEL\s*TRAILER|SEMI[\s-]?TRUCK\s*TRAILER|TRUCK\s*TRAILER)\b", "Vehicle & RV", "Street & Transit"),
    (r"\b(MOBILE\s*HOME(?:\s*PARK|\s*RESIDENCE|\s*UNIT)?|TRAILER\s*PARK(?:\s*HOMES)?|TRAILER\s*HOME|MOTORHOME\s*PARK|RV\s*PARK/TRAILER|RESIDENCE/TRAILER|TRAILER)\b", "Mobile Home", "Residential"),

    # Water & vessels
    (r"\b(CRUISE\s*SHIP|CRUISESHIP|SHIP|BOAT|VESSEL|YACHT|BARGE|FERRY|SAILBOAT|LAUNCH\s*RAMP)\b", "Ship & Boat", "Water & Wild"),
    (r"\b(OCEAN|SEA\b|SURF|OFFSHORE|^WATER$|BODY\s*OF\s*WATER)\b", "Ocean", "Water & Wild"),
    (r"\b(BEACH|COVE|SHORELINE|TIDE|WATERFRONT)\b", "Beach", "Water & Wild"),
    (r"\b(PIER|WHARF|JETTY|BREAKWATER)\b", "Pier", "Water & Wild"),
    (r"\b(HARBOR|MARINA|DOCK|PORT\b)\b", "Harbor & Dock", "Water & Wild"),
    (r"\b(L\.?A\.?\s*RIVER|LOS ANGELES RIVER|RIVERBED|RIVER\b|SAN GABRIEL RIVER)\b", "River", "Water & Wild"),
    (r"\b(AQUEDUCT|AQUADUCT|AQUEDU|CANAL|RESERVOIR|LAKE|LAKESIDE|POND|DAM\b|CREEK|STREAM|WATERFALL|LAGOON|WETLANDS)\b", "Aqueduct & Lake", "Water & Wild"),
    (r"\b(FLOOD\s*CONTROL|CHANNEL|WASH\b|STORM\s*DRAIN|DRAINAGE|CULVERT|SEWER|DITCH)\b", "Flood Channel", "Water & Wild"),
    (r"\b(SWIMMING\s*POOL|POOL\b|HOT\s*TUB|JACUZZI|\bSPA\b)\b", "Pool & Hot Tub", "Residential"),

    # Wild / terrain
    (r"\b(CAMPSITE|CAMP\s*GROUNDS?|CAMPING\s*GROUNDS?|CAMP\s*AREA)\b", "Campground", "Water & Wild"),
    (r"\b(MOUNTAIN\w*|MT\.?\b|PEAK|SUMMIT|RIDGE|CLIFF\w*|LEDGE|BLUFF|STEEP\s*TERRAIN)\b", "Mountain & Cliff", "Water & Wild"),
    (r"\b(CANYON|GORGE|RAVINE|GULLY)\b", "Canyon", "Water & Wild"),
    (r"\b(HILLSIDE|HILLTOP|HILL\b|SLOPE|EMBANKMENT|GRASSY\s*KNOLL|SCENIC\s*OVERLOOK)\b", "Hillside", "Water & Wild"),
    (r"\b(TRAILP|TRAIL\b|TRAILS\b|HIKE|HIKING|DIRT\s*PATH|UNPAVED\s*PATH|PATH\s*WAY|PATHWAY|BIKE\s*PATH|BIKEPATH|BICYCLE\s*PATH|WALKING\s*PATH|ACCESS\s*PATH)\b", "Trail & Bike Path", "Water & Wild"),
    (r"\b(DESERT|OPEN\s*FIELD|FIELD\b|MEADOW|BRUSH|FOREST|WOODS|DESERTED|WILDERNESS|WILDLIFE\s*PRESERVE|RURAL|GRASS\s*AREA|GRASS\b|GREENBELT|LANDSCAPE\b|DIRT\s*AREA)\b", "Field & Desert", "Water & Wild"),
    (r"\b(BEHIND\s*BUSHES|BUSH\w*|TREE\b|PLANTER)\b", "Trees & Brush", "Water & Wild"),

    # Custody / shelter / institution
    (r"\b(JAIL|PRISON|CORRECTION(?:AL)?|DETENTION|CUSTODY|LOCKUP|INMATE|CELL\b|JUVENILE\s*HALL|POLICE\s*DEPT|POLICE\s*DEPARTMENT|LAW\s*ENFORCEMENT)\b", "Jail & Custody", "Custodial & Shelter"),
    (r"\b(HOMELESS\s*SHELTER|SHELTER|MISSION\b|RESCUE\s*MISSION|SRO\b|INTERIM\s*HOUSING|BRIDGE\s*HOME|TINY\s*HOME|TINY\s*HOMES|TRANSITIONAL\s*(?:HOUSING|LIVING|FACILITY)|TRANSISTIONAL\s*LIVING|TEMPORARY\s*HOUSING|PERMANENT\s*(?:SUPPORTIVE\s*)?HOUSING|FAMILY\s*HOUSING|HOUSING\s*FACILITY|SECTION\s*8|VETERAN(?:S)?\s*HOUSING|VA\s*HOUSING|HOSTEL|RECUPERATIVE\s*CARE|WELFARE\s*ORGANIZATION|HALFWAY\s*(?:HOUSE|HOME))\b", "Shelter & SRO", "Custodial & Shelter"),
    (r"\b(ENCAMPMENT|ENCAMPENT|TENT\b|HOMELESS|TRANSIENT)\b", "Encampment", "Street & Transit"),
    (r"\b(REHAB\w*|DETOX|RECOVERY|SOBER\s*LIVING|SOBOR\s*LIVING|SOBERING\s*CENTER|TREATMENT\s*(?:FACIL|CENTER)|MENTAL\s*HEALTH|BEHAVIORAL\s*HEALTH|GROUP\s*HOME|WELLNESS\s*CENTER|AA\s*GROUP|NARCOTICS\s*ANONYMOUS)\b", "Rehab & Recovery", "Medical / Care"),

    # Medical (catch typos, abbreviations, legacy hospital names, and hyperbaric chambers)
    (r"\b(HYPERBARIC\s*CHAMBER)\b", "Hyperbaric Chamber", "Medical / Care"),
    (r"\b(AMBULANCE|PARAMEDIC|EMS\b|RESCUE\b|EN\s*ROUTE|EMERGENCY\s*MEDICAL\s*SERVICE)\b", "Ambulance", "Medical / Care"),
    (r"\b(BURN\s*ICU|ICU\b|NICU|PICU|CCU|INTENSIVE\s*CARE)\b", "ICU", "Medical / Care"),
    (r"\b(EMERGENCY\s*ROOM|EMERGENCY\s*DEPARTMENT|EMERGENCYROOM|ER|ED|TRAUMA\s*CENTER|URGENT\s*CARE)\b", "ER & Urgent Care", "Medical / Care"),
    (r"\b(HOSPICE|SKILLED\s*NURSING|CONVALESCENT|CONVALESENT|NURSING\s*(?:HOME|FACILITY)|ASSISTED\s*LIVING|ASSITING\s*LIVING|ASSITED\s*LIVING|CONGREGATE\s*LIVING|CARE\s*(?:GIVER\s*)?(?:FACILITY|CENTER)|LIVING\s*FACILITY|SNF|EXTENDED\s*CARE|SENIOR\s*(?:LIVING|CARE|APARTMENTS)|INDEPENDENT\s*LIVING|SUB[\s-]?ACUTE|ADULT\s*DAY\s*CENTER|ALAMO\s*HEALTH|WYNGATE|HEALTHCARE\s*CENTER|MEDICAL\s*CARE\s*CENTER|RELIGIOUS\s*NON\s*CARE)\b", "Nursing & Hospice", "Medical / Care"),
    (r"(^OR$|OPERATING\s*ROOM|\b(HOSPITAL|HOPSITAL|HOSPTIAL|HOSP\b|MEDICAL\s*(?:CENTER|FACILITY|CTR)|MED\s*CTR|CLINIC|DIALYSIS|IMAGING|CLINICAL\s*TRIAL|HEALTH\s*CARE\s*SERVICE|KAISER|CEDARS|UCLA|USC|INFIRMARY|DOCTOR|ST\.?\s*MARY(?:'S)?\s*MC|QUEEN\s*OF\s*(?:ANGELS|THE\s*VALLEY)|POMONA\s*VALLEY\s*MC|KING/DREW\s*MC|VA\s*FACILITY)\b)", "Hospital", "Medical / Care"),

    # Transit & Roads (check Parking, Gas Station, Bus Terminal, Rail Road BEFORE Airport!)
    (r"\b(GAS\s*STATION|GAS\s*SATION|GASSTA|SERVICE\s*STATION|ARCO|SHELL|CHEVRON|76\b)\b", "Gas Station", "Public & Commercial"),
    (r"\b(PARKING\s*LOT|PARKIN\s*LOT|PARKLING\s*LOT|PARKING\s*STRUCT|PARKING\s*GARAGE|PARKING)\b", "Parking Lot", "Street & Transit"),
    (r"\b(BUS\s*STOP|BUS\s*TERMINAL|BUSSTO|BUS\s*BENCH|BUSWAY|BUS\b|PUBLIC\s*TRANSPORTATION|TRANSIT)\b", "Bus & Stop", "Street & Transit"),
    (r"\b(RAIL\s*ROAD|RAILROAD|RAILRAOD|RAILWAY|TRAIN\s*TRACK|TRAINTRACKS|TRAIN\b|METRO\b|SUBWAY|LIGHT\s*RAIL|STRECR|STREETCAR|AMTRAK|METROLINK|STATION|PLATFORM)\b", "Rail & Metro", "Street & Transit"),
    # Split Aircraft / In Flight vs Airport / Terminal
    (r"\b(AIRCRAFT|AIRPLANE|PLANE\b|HELICOPTER|IN\s*FLIGHT)\b", "Aircraft", "Street & Transit"),
    (r"\b(AIRPORT|LAX\b|AIRLINE|RUNWAY|HANGAR|FLIGHT\s*GATE|TERMINAL|CARGO\s*OFF\s*LOADING)\b", "Airport", "Street & Transit"),
    (r"\b(FREEWAY|FREEBA|FWY|FWOR|FWOFR|HIGHWAY|HIGHW|HWY|INTERSTATE|INTERCHANGE|OVERPASS|UNDERPASS|ON[\s-]?RAMP|OFF[\s-]?RAMP|\bRAMP\b|MEDIAN|SHOULDER|TRAFFIC\s*ISLAND|REST\s*STOP|EXPY|EXPRESSWAY|I-\d+|SR-\d+|US-\d+)\b", "Freeway & Ramp", "Street & Transit"),
    (r"\b(BRIDGE|VIADUCT|TUNNEL)\b", "Bridge & Tunnel", "Street & Transit"),
    (r"\b(INTERSECTION|CROSS\s*WALK|CROSSWALK)\b", "Intersection", "Street & Transit"),
    (r"\b(SIDEWALK|SIDE\s*WALK|SIDWALK|SIDEWAK\w*|CURB|WALKWAY|PROMENADE|BOARDWALK|PLAZA|BENCH\b)\b", "Sidewalk & Bench", "Street & Transit"),
    (r"\b(ALLEY|ALLEYWAY|ALLY\s*WAY)\b", "Alley", "Street & Transit"),
    (r"\b(VEHICLE|VEHCILE|AUTOMOBILE|AUTO\b|CAR\b|TRUCK|VAN\b|SUV|RV\b|MOTORHOME|MOTOR\s*HOME|CAMPER|SEDAN|MOTORCYCLE|SCOOTER)\b", "Vehicle & RV", "Street & Transit"),
    (r"\b(DRIVEWAY|DRIVE\s*WAY|CARPORT)\b", "Driveway", "Residential"),
    (r"\b(PUBLIC\s*STREET|SIDE\s*STREET|STREET|STEET|ROADWAY|ROAD\b|ROADSIDE|PARKWAY|BOULEVARD|BLVD|AVENUE|AVE\b|LANE\b|\bRD\b|ACCESS\s*GATEWAY)\b", "Street", "Street & Transit"),

    # Industrial, Vacant, Construction, Storage
    (r"\b(ABANDONED|VACANT\s*BUILD|VACANT\s*LOT|VACANT|DERELICT|EMPTY\s*LOT|DIRT\s*LOT|^LOT$)\b", "Vacant Lot", "Industrial & Vacant"),
    (r"\b(EXCAVATION\s*SITE|CONSTRUCTION|SCAFFOLD|JOB\s*SITE|TRENCH)\b", "Construction Site", "Industrial & Vacant"),
    (r"\b(CARGO\s*CONTAINER|SHIPPING\s*CONTAINER|CONEX\s*CONTAINER)\b", "Shipping Container", "Industrial & Vacant"),
    (r"\b(JUNKYARD|TOW\s*YARD|DUMPSTER|TRASH|LANDFILL|SCRAP|RECYCLING|RECYCLE\s*CLOTHING)\b", "Junkyard & Bin", "Industrial & Vacant"),
    (r"\b(SELF[\s-]?STORAGE|STORAGE\s*(?:CONTAINER|SHED|UNIT|FACILITY)|COLD\s*STORAGE|WAREHOUSE|SHIPPING\s*YARD|PALLET\s*YARD|FREIGHT|\bSHED\b)\b", "Warehouse & Shed", "Industrial & Vacant"),
    (r"\b(FACTORY|PLANT\b|REFINERY|OIL\s*TANK|INDUSTRIAL|MILL\b|AUTO\s*REPAIR|SHOP\b|WORK\s*PLACE|WORKPLACE|WORK\s*SITE|WORKSITE|WORKSHOP|^WORK$|PLACE\s*OF\s*EMPLOYMENT|HONEYWELL)\b", "Industrial Site", "Industrial & Vacant"),
    (r"\b(POWER|SUBSTATION|TOWER|MANHOLE|UNDERGROUND|VAULT|ROOF|ROOFTOP|UTILITY|UTILITY\s*CLOSET)\b", "Roof & Utility", "Industrial & Vacant"),

    # Lodging
    (r"\b(MOTEL|MOTOR\s*INN|ECONO\s*LODGE|SUPER\s*8|TRAVELODGE|DAYS\s*INN)\b", "Motel", "Public & Commercial"),
    (r"\b(HOTELS?|INN\b|SUITES|RESORT|MARRIOTT|HILTON|HYATT|HOLIDAY\s*INN|BEST\s*WESTERN|SHERATON|WESTIN|AIRBNB|AIR\s*BNB|BED\s*BREAKFAST|SHORT\s*TERM\s*RENTAL|LODG)\b", "Hotel & Lodging", "Public & Commercial"),

    # Residential sub-spaces (check Hallway/Lobby/Stairs & Yard BEFORE generic BUILDING/BUSINESS!)
    (r"\b(ATTIC)\b", "Attic", "Residential"),
    (r"\b(HALLWAY|STAIRWELL|STAIR\s*WELL|STAIRCASE|STAIRS|ESCALATOR|STEPS\b|ELEVATOR|LOBBY|FOYER)\b", "Hallway & Stairs", "Residential"),
    (r"\b(BACK\s*YARD|BACKYARD|FRONT\s*YARD|FRONT\s*LAWN|REAR\s*YARD|SIDE\s*YARD|SIDEYARD|PRIVATE\s*YARD|NEIGHBORS\s*YARD|CEMENT\s*YARD|YARD\s*OF|^YARD$|LAWN\b|PATIO|PORCH|BALCON\w*|COURTYARD|GAZEBO)\b", "Yard & Patio", "Residential"),
    (r"\b(GARAGE)\b", "Garage", "Residential"),
    (r"\b(BASEMENT)\b", "Basement", "Residential"),
    (r"\b(BACKHOUSE|CABIN|RANCH|STABLES?|BARN\b|ADU\b)\b", "Cabin & Barn", "Residential"),

    # Public & Commercial
    (r"\b(RACETRACK|RACE\s*TRACK)\b", "Racetrack", "Public & Commercial"),
    (r"\b(PARK\b|RECREATION\s*&\s*PARKS|PLAYGROUND|PICNIC|SKATE|REC\s*CENTER)\b", "Park", "Public & Commercial"),
    # Split Cemetery vs Morgue / Forensic / Funeral
    (r"\b(CEMETERY|GRAVEYARD|MEMORIAL\s*PARK)\b", "Cemetery", "Funerary & Forensic"),
    (r"\b(MORTUARY|FUNERAL\s*HOME|CREMATORY|MEDICAL\s*EXAMINER|LAME-CORONER|DEPT\s*OF\s*CORONER|\bFSC\b|FORENSIC\s*SCIENCE|PLACE\s*BONES\s*FOUND)\b", "Morgue & Funeral", "Funerary & Forensic"),
    (r"\b(CHURCH|TEMPLE|MOSQUE|SYNAGOGUE|CHAPEL|WORSHIP|CATHEDRAL|PARISH|CHRISTIAN\s*SCIENCE)\b", "Place of Worship", "Public & Commercial"),
    (r"\b(SCHOOL|PUBSCH|UNIVERSITY|COLLEGE|CAMPUS|HIGH\s*SCHOOL|ELEMENTARY|DORM|STUDENT\s*HOUSING|CLASSROOM)\b", "School & Campus", "Public & Commercial"),
    # Split Library vs Cultural / Entertainment Venue
    (r"\b(LIBRARY)\b", "Library", "Public & Commercial"),
    (r"\b(MUSEUM|THEATER|THEATRE|CINEMA|GALLERY|CONCERT|VENUE|BANQUET\s*HALL|CONVENTION\s*CENTER|CASINO|ZOO|HISTORIC\s*SITE)\b", "Cultural Venue", "Public & Commercial"),
    (r"\b(CITY\s*HALL|COURTHOUSE|GOVERNMENT\s*FACILITY|LIFEGUARD|NGO|NON\s*GOVERNMENTAL)\b", "Civic Building", "Public & Commercial"),
    (r"\b(BAR\b|NIGHTCLUB|CLUB\b|LOUNGE|TAVERN|PUB\b|RESTAURANT|RESTUARANT|CAFE|COFFEE|DINER|BAKERY|FAST\s*FOOD|MCDONALD|STARBUCKS|TACO|PIZZA|WINE\s*SPIRITS|AULD\s*FELLA)\b", "Bar & Restaurant", "Public & Commercial"),
    (r"\b(MALL|STORE|CONVENIENCE\s*STORES?|7/11|MARKET|GROCERY|GROCERS|BUTCHERS|SUPERMARKET|WALMART|TARGET|COSTCO|SHOPPING|RETAIL|DEALERSHIP|AUTOMOTIVE\s*DEALER|PHARMACY|BANK|CREDIT\s*UNION|LAUNDROMAT|DRY\s*CLEANERS|SALON|MASSAGE\s*PARLOR|SHOE\s*REPAIRS|OFFICE|BUSINESS|BUISNESS|BUSIESS|COMPANY|BUILDING|COMMERCIAL|BOOTH)\b", "Store & Office", "Public & Commercial"),

    # Generic residence
    (r"^RES:?$|\b(PRIVATE\s*RESIDENCE|PRIVATE\s*RESIDENT|PRIVATE\s*RESDENCE|RESIDENCE|HOME\b|HOUSE|APARTMENTS?|APARATMENT|APT\b|CONDO|DUPLEX|TOWNHOUSE|TOWNHOME|BUNGALOW|UNIT\b|STUDIO|BEDROOM|LIVING\s*ROOM|KITCHEN|DWELLING|RESIDENTIAL|ROOM\b|COUCH|VETERAN\s*COMMUNITY)\b", "Residence", "Residential"),

    # Generic / unspecified (excluded during bundle & CSV build)
    (r"\b(GENERAL|OTHER|UNKNOWN|UNK\b|UNSPECIFIED|N/A|NONE|MISC|OUTSIDE|PUBLIC|SCENE|PENDING|MULTIPLE|PROPERTY|LND|SAME\s*AS\s*POI|^SAME$|^LOCAL$|^LAC$|LOCATION\s*OF\s*DEATH|^FACILITY$|^FENCE$|^ENCLOSURE$)\b", "General / Unspecified", "Other / Rare"),
]

EXCLUDED_CANONICAL = {"Unspecified / Blank", "General / Unspecified"}

COMPILED = [(re.compile(p, re.I), c, z) for p, c, z in CANONICAL_RULES]


def normalize(raw):
    if not raw or not str(raw).strip() or raw == "(blank)":
        return ("Unspecified / Blank", "Other / Rare")
    s = re.sub(r"\s+", " ", str(raw).strip()).rstrip(".").strip()
    for pat, canon, zone in COMPILED:
        if pat.search(s):
            return (canon, zone)
    return (s.title(), "Other / Rare")


def main():
    bundle = json.load(open(BUNDLE_PATH, encoding="utf-8"))
    raw_places = bundle["rawPlaces"]

    new_places_set = set()
    new_zones_set = set()
    row_norm = []
    for r in bundle["rows"]:
        rp = raw_places[r[6]]
        canon, zone = normalize(rp)
        # Keep super-specific rare raw entries slightly tighter in canonical if they have standalone nouns
        row_norm.append((canon, zone))
        new_places_set.add(canon)
        new_zones_set.add(zone)

    places_list = sorted(new_places_set)
    zones_list = sorted(new_zones_set)
    p_idx = {p: i for i, p in enumerate(places_list)}
    z_idx = {z: i for i, z in enumerate(zones_list)}

    for r, (canon, zone) in zip(bundle["rows"], row_norm):
        r[4] = p_idx[canon]
        r[5] = z_idx[zone]

    bundle["places"] = places_list
    bundle["zones"] = zones_list
    bundle["meta"]["uniqueCanonicalPlaces"] = len(places_list)

    with open(BUNDLE_PATH, "w", encoding="utf-8") as f:
        json.dump(bundle, f, separators=(",", ":"))

    # Update CSV too
    rows_csv = []
    with open(CSV_PATH, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        fields = reader.fieldnames
        for row in reader:
            canon, zone = normalize(row["place_raw"])
            row["place_canonical"] = canon
            row["zone"] = zone
            rows_csv.append(row)
    with open(CSV_PATH, "w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(rows_csv)

    cnt = Counter(c for c, _ in row_norm)
    print(f"Re-normalized cleanly! Canonical places: {len(places_list)} | Zones: {len(zones_list)} | Raw strings: {len(raw_places)}")
    print("Top 15:")
    for p, n in cnt.most_common(15):
        print(f"  {n:6d}  {p}")
    print("\nRare (n <= 5):")
    rare = sorted([(p, n) for p, n in cnt.items() if n <= 5], key=lambda x: (x[1], x[0]))
    print(f"  Count of canonical types with n <= 5: {len(rare)}")
    for p, n in rare:
        print(f"  {n:4d}  {p}")


if __name__ == "__main__":
    main()
