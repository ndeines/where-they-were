/* ==========================================================================
   OBSERVATIONS STRIP ("Marginalia") — Human-Editable Content File
   --------------------------------------------------------------------------
   This controls the rotating one-line notes displayed just below the street
   illustration on https://wheretheywere.la/.

   You can edit this file directly on GitHub (click the pencil icon, change
   any line, and commit to `main`). GitHub Pages will automatically rebuild
   and update the live site in ~20 seconds.

   Tips:
   - Set `enabled: false` on any entry to temporarily hide it.
   - Simple HTML like <strong>...</strong> is supported inside `text`.
   - Keep {placeholders} inside curly braces intact so numbers update
     automatically when you switch eras (All, 2020–26, 2010–19, pre-2010).
   - For `link`, use a canonical place name (e.g. "Street"), "__about__",
     or null to show no link button.
   - Add purely hand-written notes anytime inside `custom: [ ... ]` below.
   ========================================================================== */

window.OBSERVATIONS_CONFIG = {
  // 1. Rotation timing in milliseconds (8500 = 8.5 seconds per note)
  intervalMs: 8500,

  // 2. Hand-written notes (mixed into the rotation automatically).
  //    Optional `eras`: e.g. ["all"] or ["2020s", "2010s"] (omit for every era).
  custom: [
    // Uncomment to add your own note:
    // {
    //   enabled: true,
    //   text: "Every entry here began as a few words typed by an investigator in the field.",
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
  },

  // 4. Live-computed templates (values inside {braces} update automatically).
  templates: {
    // Concentration & top places
    top2_share: {
      enabled: true,
      text: "Most lives here end in familiar places: <strong>{top2_share}</strong> died {top1_at} or {top2_at}{era_in}.",
    },
    top1_share: {
      enabled: true,
      text: "More people die {top1_at} than anywhere else — {top1_share} of everyone in these records{era_in}.",
    },
    runner_up: {
      enabled: true,
      text: "<strong>{top2_cap}</strong> comes right behind {top1_name} — {top2_count} people{era_in}.",
    },
    top3_share: {
      enabled: true,
      text: "Just three places — {top1_name}, {top2_name}, and {top3_name} — hold about <strong>{top3_pct} percent</strong> of the archive{era_in}.",
    },

    // Rare tail & single-case places
    rare_tail: {
      enabled: true,
      text: "<strong>{rare_count_word}</strong> kinds of places appear fifteen times or fewer — a quiet corner of the city’s memory, just {rare_sum} people in all{era_in}.",
    },
    single_place_one: {
      enabled: true,
      text: "One place shows up only a single time here: <strong>{single1_name}</strong>.",
    },
    single_place_many: {
      enabled: true,
      text: "<strong>{singles_count_word}</strong> places appear only once{era_in}, including <strong>{single1_name}</strong> and {single2_name}.",
    },

    // Age extremes & spreads
    age_youngest_common: {
      enabled: true,
      text: "Among more common places, people who die in <strong>{name}</strong> are the youngest — typically around age <strong>{median}</strong>.",
    },
    age_oldest_common: {
      enabled: true,
      text: "Among more common places, people at <strong>{name}</strong> are the oldest — typically around age <strong>{median}</strong>.",
    },
    age_spread_widest: {
      enabled: true,
      text: "<strong>{name_cap}</strong> spans one of the widest age ranges here, with most people between <strong>{p25} and {p75}</strong>.",
    },
    age_spread_narrow: {
      enabled: true,
      text: "Most people who die in <strong>{name}</strong> are close in age — usually between <strong>{p25} and {p75}</strong>.",
    },

    // Iconic Los Angeles places
    place_street: {
      enabled: true,
      text: "On LA’s <strong>streets</strong>, people tend to die around age <strong>{median}</strong> — {vs_usual}{era_in}.",
    },
    place_freeway: {
      enabled: true,
      text: "On <strong>freeways and ramps</strong>, life rarely reaches old age; the typical person is around <strong>{median}</strong>{era_in}.",
    },
    place_nursing: {
      enabled: true,
      text: "At <strong>nursing homes and hospice</strong>, lives stretch longest — typically around age <strong>{median}</strong>{era_in}.",
    },
    place_alley: {
      enabled: true,
      text: "Quiet <strong>alleys</strong> appear {count} times here, where the typical person is around <strong>{median}</strong>.",
    },
    place_jail: {
      enabled: true,
      text: "In <strong>jail and custody</strong>, people typically die around age <strong>{median}</strong> — {vs_usual}.",
    },
    place_rehab: {
      enabled: true,
      text: "Inside <strong>rehab and recovery</strong> spaces, the typical age is <strong>{median}</strong> — {vs_usual}.",
    },
    place_hospital: {
      enabled: true,
      text: "Inside <strong>hospitals</strong>, the typical person is around age <strong>{median}</strong> — {vs_usual}.",
    },

    // Pairwise LA contrasts (hi/lo always auto-order by count)
    pair_vehicle_sidewalk: {
      enabled: true,
      text: "More people here die {hi_prep} <strong>{hi_name}</strong> than {lo_prep} {lo_name} ({hi_count} compared with {lo_count}){era_in}.",
    },
    pair_motel_hotel: {
      enabled: true,
      text: "<strong>{hi_cap}</strong> turns up <strong>{ratio}</strong> as often as {lo_name}{era_in} — a quiet portrait of how the city lives.",
    },
    pair_parking_garage: {
      enabled: true,
      text: "<strong>{hi_cap}</strong> shows up <strong>{ratio}</strong> as often as {lo_name} ({hi_count} vs {lo_count}){era_in}.",
    },
    pair_shelter_encampment: {
      enabled: true,
      text: "<strong>{hi_label_cap}</strong> outnumber {lo_label} ({hi_count} to {lo_count}){med_bit}{era_in}.",
    },
    pair_rail_bus: {
      enabled: true,
      text: "<strong>{hi_cap}</strong> appears <strong>{ratio}</strong> as often as {lo_name} in the city’s files{era_in}.",
    },
    pair_mountain_beach: {
      enabled: true,
      text: "More lives end at <strong>{hi_name}</strong> than at {lo_name} ({hi_count} vs {lo_count}){era_in}.",
    },
    pair_ocean_pier: {
      enabled: true,
      text: "The open <strong>ocean</strong> appears {ocean_count} times here; <strong>piers</strong> only {pier_count}{era_in}.",
    },
    pair_river_lake: {
      enabled: true,
      text: "Along the <strong>river and riverbed</strong>: {river_count} people. At <strong>lakes and aqueducts</strong>: {lake_count}{era_in}.",
    },
    pair_aircraft_airport: {
      enabled: true,
      text: "More deaths are tied to <strong>{hi_name}</strong> than to {lo_name} ({hi_count} vs {lo_count}){era_in}.",
    },
    pair_park_hillside: {
      enabled: true,
      text: "City <strong>parks</strong> hold {park_count} stories here; <strong>hillsides and embankments</strong> hold {hillside_count}{era_in}.",
    },

    // Clusters
    cluster_outdoor: {
      enabled: true,
      text: "Outside walls and roofs — on streets, sidewalks, alleys, freeways, and inside cars — sit <strong>{count}</strong> people, {share} in the archive{era_in}.",
    },
    cluster_water_wild: {
      enabled: true,
      text: "Los Angeles’s water and wild edges — oceans, beaches, harbors, rivers, flood channels, canyons, and mountains — make up <strong>{share}</strong> of the archive{era_in} ({count} people).",
    },

    // Calendar & seasons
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
      text: "{season} runs a little heavier here: <strong>{hi_month}</strong> holds {hi_count} people, compared with {lo_count} in {lo_month}.",
    },
    season_biggest_swing: {
      enabled: true,
      text: "Of all the larger places, <strong>{name}</strong> moves most with the seasons — {peak_month} brings <strong>{ratio}</strong> as many deaths as its quietest month.",
    },

    // Archive shape & completeness
    archive_age_middle: {
      enabled: true,
      text: "Look at everyone here at once{era_in} and the middle falls right around age <strong>{median}</strong> — half died between <strong>{p25} and {p75}</strong>.",
    },
    archive_age_coverage: {
      enabled: true,
      text: "{lead} includes an age — {with_age} out of {total} people carry that number.",
    },
    archive_year_span: {
      enabled: true,
      text: "These records span from <strong>{min_year} to {max_year}</strong> — {years} years of Los Angeles, kept one brief line at a time.",
    },
    archive_pre2000: {
      enabled: true,
      text: "Only a small sliver of these files dates before 2000; almost all of the county’s online record begins in this century.",
    },
    archive_most_variants: {
      enabled: true,
      text: "Investigators wrote down “{name}” <strong>{raw_count}</strong> different ways before we gathered them under one name.",
    },
    archive_raw_total: {
      enabled: true,
      text: "Behind these <strong>{place_count}</strong> simple place names sit <strong>{raw_count}</strong> different typed and abbreviated descriptions.",
    },
  },
};
