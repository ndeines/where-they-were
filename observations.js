/* ==========================================================================
   OBSERVATIONS STRIP ("Marginalia") — Human-Editable Content File
   --------------------------------------------------------------------------
   Controls the rotating one-line notes displayed just below the street
   illustration on https://wheretheywere.la/.

   Edit directly on GitHub (pencil icon -> edit -> Commit changes to `main`)
   and GitHub Pages will rebuild and redeploy automatically in ~20 seconds.

   HOUSE STYLE & BOLDING RULES
   ---------------------------
   1. Voice: Quiet, observant, unhurried, and respectful — short declarative
      sentences in plain English. No jargon (median, IQR, baseline, log, n=),
      no hype words, no exclamation marks.
   2. Bolding rule: EXACTLY ONE <strong>...</strong> anchor per line.
      Bold the single focal fact — either the headline figure/share/ratio/
      age/year OR the featured place/month/day name, never two phrases in
      one note and never zero.
   3. Typography:
      - Use curly apostrophes (’) and curly quotes (“…”), not straight quotes.
      - Put one space on each side of an em dash ( — ), at most one per line.
      - End every observation with a period (.).
      - Write ages as "age 41" and shares in plain phrasing ("about one in
        eight", "more than a third").
   4. Controls:
      - Set `enabled: false` on any entry to hide it without deleting it.
      - Keep {placeholders} intact so numbers recalculate when eras change.
      - Add purely hand-written notes anytime inside `custom: [ ... ]`.
   ========================================================================== */

window.OBSERVATIONS_CONFIG = {
  // 1. Rotation speed in milliseconds (8500 = 8.5 seconds per note)
  intervalMs: 8500,

  // 2. Hand-written notes mixed into the rotation automatically.
  //    Optional `eras`: e.g. ["all"] or ["2020s", "2010s"] (omit for all eras).
  //    For `link`, use a place name (e.g. "Street"), "__about__", or null.
  custom: [
    // Example (uncomment to include):
    // {
    //   enabled: true,
    //   text: "Every entry here began as a few words typed in <strong>the field</strong>.",
    //   link: "__about__",
    //   eras: ["all"],
    // },
  ],

  // 3. Spoken phrasing for the 73 canonical place names.
  friendlyNames: {
    "Hospital": "a hospital",
    "Residence": "home",
    "Street": "the street",
    "Vehicle & RV": "a vehicle or RV",
    "Sidewalk & Bench": "a sidewalk or bench",
    "Motel": "a motel",
    "Hotel & Lodging": "a hotel",
    "Freeway & Ramp": "a freeway or ramp",
    "Nursing & Hospice": "a nursing home or hospice",
    "Parking Lot": "a parking lot",
    "Garage": "a garage",
    "Alley": "an alley",
    "Jail & Custody": "jail or custody",
    "Rehab & Recovery": "rehab or recovery",
    "Rail & Metro": "a train or Metro line",
    "Bus & Stop": "a bus or bus stop",
    "Mountain & Cliff": "a mountain or cliff",
    "Beach": "the beach",
    "Aircraft": "an aircraft",
    "Airport": "an airport",
    "Ocean": "the ocean",
    "Pier": "a pier",
    "River": "a river or riverbed",
    "Aqueduct & Lake": "a lake or aqueduct",
    "Park": "a park",
    "Hillside": "a hillside",
    "Shelter & SRO": "a shelter or SRO",
    "Encampment": "an encampment",
    "Junkyard & Bin": "a junkyard or bin",
    "Hyperbaric Chamber": "a hyperbaric chamber",
    "Amusement Park": "an amusement park",
    "Golf Course": "a golf course",
    "Shooting Range": "a shooting range",
    "Morgue & Funeral": "a morgue or funeral home",
    "Cemetery": "a cemetery",
    "Cabin & Barn": "a cabin or barn",
    "Campground": "a campground",
    "Pool & Hot Tub": "a pool or hot tub",
    "Restroom & Bath": "a restroom or bath",
    "School & Campus": "a school or campus",
    "Place of Worship": "a place of worship",
    "Civic Building": "a civic building",
    "Industrial Site": "an industrial site",
    "Warehouse & Shed": "a warehouse or shed",
    "Store & Office": "a store or office",
    "Bar & Restaurant": "a bar or restaurant",
    "Yard & Patio": "a yard or patio",
    "Driveway": "a driveway",
    "Mobile Home": "a mobile home",
    "Canyon": "a canyon",
    "Flood Channel": "a flood channel",
    "Hallway & Stairs": "a hallway or stairs",
    "Trail & Bike Path": "a trail or bike path",
    "Trees & Brush": "trees or brush",
    "Vacant Lot": "a vacant lot",
    "Construction Site": "a construction site",
    "Shipping Container": "a shipping container",
    "Library": "a library",
    "Cultural Venue": "a cultural venue",
    "Racetrack": "a racetrack",
    "Attic": "an attic",
    "Basement": "a basement",
    "Gym & Sports": "a gym or sports venue",
    "Bridge & Tunnel": "a bridge or tunnel",
    "Intersection": "an intersection",
    "Roof & Utility": "a roof or utility space",
    "Harbor & Dock": "a harbor or dock",
    "Ship & Boat": "a ship or boat",
    "Gas Station": "a gas station",
    "Ambulance": "an ambulance",
    "ICU": "an ICU",
    "ER & Urgent Care": "an ER or urgent care",
    "Field & Desert": "a field or desert",
  },

  // 4. Live-computed templates (67 entries — each has exactly ONE <strong> tag).
  templates: {
    // --- Concentration & top places ---
    top2_share: {
      enabled: true,
      text: "Here most lives end in familiar places — <strong>{top2_share}</strong> died {top1_at} or {top2_at}{era_in}.",
    },
    top1_share: {
      enabled: true,
      text: "More people die {top1_at} than anywhere else, <strong>{top1_share}</strong> of everyone in these records{era_in}.",
    },
    runner_up: {
      enabled: true,
      text: "{top2_cap} comes right behind {top1_name}, accounting for <strong>{top2_count} people</strong>{era_in}.",
    },
    top3_share: {
      enabled: true,
      text: "Just three places — {top1_name}, {top2_name}, and {top3_name} — hold <strong>about {top3_pct} percent</strong> of the archive{era_in}.",
    },

    // --- Rare tail & single-case places ---
    rare_tail: {
      enabled: true,
      text: "<strong>{rare_count_word} kinds of places</strong> appear fifteen times or fewer, holding {rare_sum} people in all{era_in}.",
    },
    single_place_one: {
      enabled: true,
      text: "One place appears only a single time here — <strong>{single1_name}</strong>.",
    },
    single_place_many: {
      enabled: true,
      text: "<strong>{singles_count_word} places</strong> appear only once{era_in}, including {single1_name} and {single2_name}.",
    },

    // --- Age extremes, spreads & life stages ---
    age_youngest_common: {
      enabled: true,
      text: "Among more common places, people who die in {name} are the youngest — typically around <strong>age {median}</strong>.",
    },
    age_oldest_common: {
      enabled: true,
      text: "Among more common places, people at {name} are the oldest — typically around <strong>age {median}</strong>.",
    },
    age_spread_widest: {
      enabled: true,
      text: "{name_cap} spans one of the widest age ranges here, with half of its people between <strong>{p25} and {p75}</strong>.",
    },
    age_spread_narrow: {
      enabled: true,
      text: "Most people who die in {name} are close in age, typically between <strong>{p25} and {p75}</strong>.",
    },
    age_under_1: {
      enabled: true,
      text: "The archive includes <strong>{count} infants</strong> under a year old{era_in}, most of them in a hospital or at home.",
    },
    age_under_18: {
      enabled: true,
      text: "Of the people in these files{era_in}, <strong>{count} were under 18</strong>.",
    },
    age_80_plus: {
      enabled: true,
      text: "<strong>{count} people</strong> in these records{era_in} lived to 80 or older.",
    },
    age_90_plus: {
      enabled: true,
      text: "Lives in the 90s appear <strong>{count} times</strong> here{era_in}, mostly at home, in a hospital, or in nursing care.",
    },
    age_100_plus: {
      enabled: true,
      text: "<strong>{count} people</strong> in this archive{era_in} reached age 100 or beyond.",
    },

    // --- Iconic Los Angeles places ---
    place_street: {
      enabled: true,
      text: "On LA’s streets, people typically die around <strong>age {median}</strong> — {vs_usual}{era_in}.",
    },
    place_freeway: {
      enabled: true,
      text: "On freeways and ramps, life rarely reaches old age; the typical person is around <strong>age {median}</strong>{era_in}.",
    },
    place_nursing: {
      enabled: true,
      text: "At nursing homes and hospice, lives stretch longest — typically around <strong>age {median}</strong>{era_in}.",
    },
    place_alley: {
      enabled: true,
      text: "Quiet alleys appear <strong>{count} times</strong> here{era_in}, where the typical person is around age {median}.",
    },
    place_jail: {
      enabled: true,
      text: "In jail and custody, people typically die around <strong>age {median}</strong> — {vs_usual}.",
    },
    place_rehab: {
      enabled: true,
      text: "Inside rehab and recovery spaces, the typical death comes around <strong>age {median}</strong> — {vs_usual}.",
    },
    place_hospital: {
      enabled: true,
      text: "Inside hospitals, the typical person is around <strong>age {median}</strong> — {vs_usual}.",
    },

    // --- Pairwise Los Angeles contrasts (auto-ordered high to low) ---
    pair_vehicle_sidewalk: {
      enabled: true,
      text: "More people here die {hi_prep} <strong>{hi_name}</strong> than {lo_prep} {lo_name} ({hi_count} compared with {lo_count}){era_in}.",
    },
    pair_motel_hotel: {
      enabled: true,
      text: "{hi_cap} turns up <strong>{ratio}</strong> as often as {lo_name}{era_in} — a quiet portrait of how the city lives.",
    },
    pair_parking_garage: {
      enabled: true,
      text: "{hi_cap} appears <strong>{ratio}</strong> as often as {lo_name} ({hi_count} compared with {lo_count}){era_in}.",
    },
    pair_shelter_encampment: {
      enabled: true,
      text: "<strong>{hi_label_cap}</strong> outnumber {lo_label} ({hi_count} to {lo_count}){med_bit}{era_in}.",
    },
    pair_rail_bus: {
      enabled: true,
      text: "{hi_cap} appears <strong>{ratio}</strong> as often as {lo_name} in the county’s files{era_in}.",
    },
    pair_mountain_beach: {
      enabled: true,
      text: "More lives end at <strong>{hi_name}</strong> than at {lo_name} ({hi_count} compared with {lo_count}){era_in}.",
    },
    pair_ocean_pier: {
      enabled: true,
      text: "The open ocean appears {ocean_count} times here, compared with <strong>{pier_count}</strong> at piers{era_in}.",
    },
    pair_river_lake: {
      enabled: true,
      text: "Along the river and riverbed, <strong>{river_count} people</strong> appear, compared with {lake_count} at lakes and aqueducts{era_in}.",
    },
    pair_aircraft_airport: {
      enabled: true,
      text: "More deaths are tied to <strong>{hi_name}</strong> than to {lo_name} ({hi_count} compared with {lo_count}){era_in}.",
    },
    pair_park_hillside: {
      enabled: true,
      text: "City parks hold <strong>{park_count} entries</strong> here, while hillsides and embankments hold {hillside_count}{era_in}.",
    },
    pair_pool_ocean: {
      enabled: true,
      text: "More lives end in <strong>{hi_name}</strong> than in {lo_name} ({hi_count} compared with {lo_count}){era_in}.",
    },
    pair_yard_hallway: {
      enabled: true,
      text: "{hi_cap} appears <strong>{ratio}</strong> as often as {lo_name} ({hi_count} compared with {lo_count}){era_in}.",
    },
    pair_driveway_garage: {
      enabled: true,
      text: "Between the edges of a house, <strong>{hi_name}</strong> outnumbers {lo_name} ({hi_count} compared with {lo_count}){era_in}.",
    },
    pair_bar_gas: {
      enabled: true,
      text: "{hi_cap} appears <strong>{ratio}</strong> as often as {lo_name} ({hi_count} compared with {lo_count}){era_in}.",
    },
    pair_library_worship: {
      enabled: true,
      text: "{hi_cap} appears {hi_count} times here; {lo_name} appears <strong>{lo_count}</strong>{era_in}.",
    },
    pair_vacant_construction: {
      enabled: true,
      text: "In open and unfinished urban ground, <strong>{hi_name}</strong> outnumbers {lo_name} ({hi_count} compared with {lo_count}){era_in}.",
    },
    pair_harbor_ship: {
      enabled: true,
      text: "Out on the water, <strong>{hi_name}</strong> outnumbers {lo_name} ({hi_count} compared with {lo_count}){era_in}.",
    },
    pair_morgue_cemetery: {
      enabled: true,
      text: "Even among places of remembrance, <strong>{hi_name}</strong> outnumbers {lo_name} ({hi_count} compared with {lo_count}){era_in}.",
    },
    pair_basement_attic: {
      enabled: true,
      text: "In a city with few cellars, <strong>{hi_name}</strong> still outnumbers {lo_name} ({hi_count} compared with {lo_count}){era_in}.",
    },
    pair_flood_canyon: {
      enabled: true,
      text: "Across drainage and ravine, <strong>{hi_name}</strong> outnumbers {lo_name} ({hi_count} compared with {lo_count}){era_in}.",
    },
    pair_store_industrial: {
      enabled: true,
      text: "{hi_cap} accounts for <strong>{hi_count} entries</strong> here, far ahead of {lo_name} at {lo_count}{era_in}.",
    },
    pair_shooting_golf: {
      enabled: true,
      text: "Among leisure grounds, <strong>{hi_name}</strong> outnumbers {lo_name} ({hi_count} compared with {lo_count}){era_in}.",
    },
    pair_ambulance_icu: {
      enabled: true,
      text: "At the edge of medical care, <strong>{hi_name}</strong> outnumbers {lo_name} ({hi_count} compared with {lo_count}){era_in}.",
    },

    // --- Clusters & era shifts ---
    cluster_outdoor: {
      enabled: true,
      text: "Outside walls and roofs — on streets, sidewalks, alleys, freeways, and inside cars — sit <strong>{count} people</strong>, {share} of the archive{era_in}.",
    },
    cluster_water_wild: {
      enabled: true,
      text: "Los Angeles’s water and wild edges — oceans, beaches, harbors, rivers, flood channels, canyons, and mountains — hold <strong>{share}</strong> of the archive{era_in}.",
    },
    cluster_funerary: {
      enabled: true,
      text: "Only <strong>{count} people</strong> in these files{era_in} died in a cemetery, morgue, or funeral home.",
    },
    era_shift_home_hospital: {
      enabled: true,
      text: "Hospitals and homes traded places between the 2000s and the 2020s — home grew from {home_2000s} percent to <strong>{home_2020s} percent</strong> of all records.",
    },
    era_shift_sidewalk: {
      enabled: true,
      text: "On sidewalks and benches, recorded deaths rose from {count_2000s} in the 2000s to <strong>{count_2020s}</strong> in the 2020s.",
    },

    // --- Calendar, days & seasons ---
    month_peak: {
      enabled: true,
      text: "<strong>{month}</strong> is the heaviest month of the year{era_in}, bringing more recorded deaths than any other month.",
    },
    month_low: {
      enabled: true,
      text: "<strong>{month}</strong> is the quietest month on the calendar{era_in}, with the fewest deaths overall.",
    },
    season_contrast: {
      enabled: true,
      text: "{season} runs a little heavier here — {hi_month} holds <strong>{hi_count} people</strong>, compared with {lo_count} in {lo_month}.",
    },
    season_biggest_swing: {
      enabled: true,
      text: "Of the larger places, {name} moves most with the seasons — {peak_month} brings <strong>{ratio}</strong> as many deaths as its quietest month.",
    },
    dow_peak_low: {
      enabled: true,
      text: "By day of the week{era_in}, <strong>{peak_day}</strong> brings the most entries ({peak_count}) and {low_day} the fewest ({low_count}).",
    },
    holiday_new_years: {
      enabled: true,
      text: "New Year’s Day holds <strong>{ny_count} entries</strong> across the archive, compared with roughly {avg_daily} on a typical calendar day.",
    },
    year_peak: {
      enabled: true,
      text: "The busiest single year here{era_in} is <strong>{peak_year}</strong>, with {peak_count} recorded deaths.",
    },

    // --- Archive shape, continuity & typed phrasing ---
    archive_age_middle: {
      enabled: true,
      text: "Look at everyone here at once{era_in} and the middle falls right around <strong>age {median}</strong> — half died between {p25} and {p75}.",
    },
    archive_age_coverage: {
      enabled: true,
      text: "{lead} includes an age — <strong>{with_age}</strong> out of {total} people carry that number.",
    },
    archive_missing_age: {
      enabled: true,
      text: "Only <strong>{missing_age} files</strong> out of {total}{era_in} carry no recorded age at all.",
    },
    archive_year_span: {
      enabled: true,
      text: "Nearly everything here falls in <strong>2000 to {max_year}</strong> — {years} years of Los Angeles, plus a few hundred earlier entries.",
    },
    archive_oldest_record: {
      enabled: true,
      text: "One lone outlier is dated <strong>{min_year}</strong> (a cemetery case numbered in 2006), fifty-one years before the rest begin in 1992.",
    },
    archive_every_year: {
      enabled: true,
      text: "<strong>{count_word} kinds of places</strong> appear in every single year from 2000 through {max_year} without a quiet year.",
    },
    archive_pre2000: {
      enabled: true,
      text: "Only a thin sliver of these files dates <strong>before 2000</strong>; almost all of the online record begins in this century.",
    },
    archive_most_variants: {
      enabled: true,
      text: "Investigators wrote down “{name}” <strong>{raw_count} different ways</strong> before we gathered them under one name.",
    },
    archive_raw_total: {
      enabled: true,
      text: "Behind these {place_count} simple place names sit <strong>{raw_count} typed descriptions</strong> and abbreviations.",
    },
  },
};
