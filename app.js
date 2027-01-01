/* ==========================================================================
   WHERE THEY WERE — Full LA County Medical Examiner Archive
   Quiet architectural monograph backed by gzipped columnar arrays (~25ms ops).
   ========================================================================== */

(function () {
  "use strict";

  const AGE_BINS = [
    { label: "0–9" }, { label: "10–19" }, { label: "20–29" }, { label: "30–39" }, { label: "40–49" },
    { label: "50–59" }, { label: "60–69" }, { label: "70–79" }, { label: "80–89" }, { label: "90+" },
  ];

  const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  const MONTH_FULL = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

  const SCENE_META = {
    morning: "Quiet early morning Los Angeles street corner with empty bench and unlit streetlamp",
    afternoon: "Sun-bleached afternoon Los Angeles street corner with empty bench and unlit streetlamp",
    dusk: "Quiet twilight Los Angeles street corner with empty bench and glowing streetlamp",
    night: "Quiet late-night Los Angeles street corner with empty bench beneath a glowing amber streetlamp",
  };

  const state = {
    bundle: null,
    cohortRows: [],         // array of raw row indices active in current era
    totalRows: 0,
    mode: "canonical",      // "canonical" | "raw"
    cohort: "all",          // "all" | "2020s" | "2010s" | "pre2010"
    search: "",
    tier: "all",            // "all" | "anomaly" | "rare" | "common"
    zone: "all",
    sort: "count_desc",
    ageMode: "pct",         // "pct" | "count"
    specMode: "age_freq",   // "age_freq" | "zipf" | "rare"
    timeMode: "month",      // "month" | "year"
    activeTab: "overview",
    scenePref: "auto",
    currentScene: null,
    selectedKey: null,
    aboutOpen: false,
    tourOpen: false,
    showAllRawChips: false,
    rawFilter: null,
    recordsEra: "newest",
    observations: [],
    obsIdx: 0,
    obsPaused: false,
    obsHoverPaused: false,
    obsTimer: null,
    obsFadeTimer: null,

    baseline: null,
    groups: [],
    groupMap: new Map(),
    filteredGroups: [],
  };

  const els = {};

  function $(id) { return document.getElementById(id); }

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function fmtNum(n) {
    return n == null || isNaN(n) ? "—" : Number(n).toLocaleString("en-US");
  }

  /* ==========================================================================
     Optional Google Analytics 4 (GA4) — inert until <meta name="ga-measurement-id">
     has a valid G-... ID. Never transmits names, case IDs, or raw search text.
     ========================================================================== */
  let gaEnabled = false;
  function initAnalytics() {
    const meta = document.querySelector('meta[name="ga-measurement-id"]');
    const id = meta ? String(meta.getAttribute("content") || "").trim() : "";
    if (!/^G-[A-Z0-9]+$/i.test(id)) return;
    window.dataLayer = window.dataLayer || [];
    window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
    window.gtag("js", new Date());
    window.gtag("config", id, { anonymize_ip: true });
    const s = document.createElement("script");
    s.async = true;
    s.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
    document.head.appendChild(s);
    gaEnabled = true;
  }

  function trackEvent(name, params) {
    if (!gaEnabled || typeof window.gtag !== "function") return;
    try {
      window.gtag("event", name, params || {});
    } catch (_) { /* never interrupt explorer UI */ }
  }

  function toTitleCase(str) {
    return String(str || "")
      .toLowerCase()
      .replace(/(^|[\s\-/(\u2013\u2014&."])(\p{L})/gu, (_, sep, ch) => sep + ch.toUpperCase());
  }

  function shortLabel(full) {
    return String(full || "");
  }

  function yearOf(ymVal) {
    return ymVal > 0 ? 1900 + (ymVal >> 4) : 0;
  }

  function monthOf(ymVal) {
    return ymVal > 0 ? (ymVal & 15) : 0;
  }

  function quantile(sorted, q) {
    if (!sorted.length) return null;
    const pos = (sorted.length - 1) * q;
    const base = Math.floor(pos);
    const rest = pos - base;
    return sorted[base + 1] !== undefined
      ? sorted[base] + rest * (sorted[base + 1] - sorted[base])
      : sorted[base];
  }

  function computeAgeStatsFromIndices(rowIndices) {
    const agesArr = state.bundle.age;
    const vals = [];
    const bins = new Array(10).fill(0);
    let sum = 0;

    for (let k = 0; k < rowIndices.length; k++) {
      const a = agesArr[rowIndices[k]];
      if (a >= 0) {
        vals.push(a);
        sum += a;
        bins[Math.min(9, Math.floor(a / 10))]++;
      }
    }

    const n = vals.length;
    if (!n) {
      return { n: 0, mean: null, median: null, sd: null, p25: null, p75: null, min: null, max: null, bins };
    }
    const mean = sum / n;
    let varSum = 0;
    for (let i = 0; i < n; i++) {
      const d = vals[i] - mean;
      varSum += d * d;
    }
    // Fast numeric sort using Int16Array
    const typed = Int16Array.from(vals);
    typed.sort();
    return {
      n, mean,
      median: quantile(typed, 0.5),
      sd: Math.sqrt(varSum / n),
      p25: quantile(typed, 0.25),
      p75: quantile(typed, 0.75),
      min: typed[0],
      max: typed[n - 1],
      bins,
    };
  }

  function rarityTier(count) {
    if (count <= 2) return "anomaly";
    if (count <= 15) return "rare";
    if (count <= 99) return "uncommon";
    return "common";
  }

  /* ==========================================================================
     Time-of-Day Street Scene (follows user's local timezone automatically)
     ========================================================================== */
  function getSceneSrc(name) {
    if (window.__BANNER_SCENES__ && window.__BANNER_SCENES__[name]) return window.__BANNER_SCENES__[name];
    return `./assets/banner_${name}.jpg`;
  }

  function resolveSceneName() {
    if (state.scenePref && state.scenePref !== "auto" && SCENE_META[state.scenePref]) return state.scenePref;
    const h = new Date().getHours();
    if (h >= 6 && h < 12) return "morning";
    if (h >= 12 && h < 17) return "afternoon";
    if (h >= 17 && h < 21) return "dusk";
    return "night";
  }

  let fadeTimer = null;
  function applyScene(immediate) {
    const name = resolveSceneName();
    if (!els.heroBannerImg) return;
    const src = getSceneSrc(name);
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "local time";
    const label = name.charAt(0).toUpperCase() + name.slice(1);
    els.heroBannerImg.alt = SCENE_META[name] || SCENE_META.dusk;
    els.heroBannerImg.title = `${label} light (${state.scenePref === "auto" ? tz : "manual preview"})`;
    if (state.currentScene === name && els.heroBannerImg.getAttribute("src") === src) return;

    if (immediate || !els.heroBannerFade || !state.currentScene) {
      els.heroBannerImg.src = src;
      if (els.heroBannerFade) {
        els.heroBannerFade.classList.remove("show");
        els.heroBannerFade.src = src;
      }
      state.currentScene = name;
      return;
    }

    state.currentScene = name;
    clearTimeout(fadeTimer);
    let started = false;
    const triggerFade = () => {
      if (started) return;
      started = true;
      requestAnimationFrame(() => els.heroBannerFade.classList.add("show"));
      fadeTimer = setTimeout(() => {
        els.heroBannerImg.src = src;
        els.heroBannerFade.classList.remove("show");
      }, 640);
    };
    els.heroBannerFade.classList.remove("show");
    els.heroBannerFade.onload = triggerFade;
    els.heroBannerFade.src = src;
    if (els.heroBannerFade.complete && els.heroBannerFade.naturalWidth > 0) triggerFade();
  }

  /* ==========================================================================
     Minimalist Architectural SVG Icons (Flat Editorial Monograph Aesthetic)
     Strict 24x24 integer grid, uniform hairline charcoal stroke, flat spot fills
     ========================================================================== */
  function getIsoIcon(label, zone) {
    const s = String(label || "").toLowerCase();
    const z = String(zone || "").toLowerCase();
    const ink = "#222326";
    const paper = "#f7f2e7";
    const cream = "#efe7d6";
    const stone = "#dfd4bf";
    const slate = "#7e96a8";
    const mist = "#c8d3db";
    const sage = "#9eb0a2";
    const ochre = "#e4c786";
    const terra = "#c87b64";

    const svg = (inner) =>
      `<svg viewBox="0 0 24 24" fill="none" stroke="${ink}" stroke-width="0.95" stroke-linecap="square" stroke-linejoin="miter" shape-rendering="geometricPrecision">${inner}</svg>`;

    // Recreation & sports (specific overrides first)
    if (/shooting range/.test(s)) {
      return svg(`<circle cx="12" cy="12" r="8" fill="${paper}"/><circle cx="12" cy="12" r="4.8" fill="${cream}"/><circle cx="12" cy="12" r="1.8" fill="${terra}" stroke="none"/><line x1="12" y1="2.5" x2="12" y2="6.2"/><line x1="12" y1="17.8" x2="12" y2="21.5"/><line x1="2.5" y1="12" x2="6.2" y2="12"/><line x1="17.8" y1="12" x2="21.5" y2="12"/>`);
    }
    if (/golf/.test(s)) {
      return svg(`<line x1="3" y1="19" x2="21" y2="19"/><ellipse cx="12" cy="19" rx="6" ry="1.8" fill="${sage}"/><line x1="11" y1="18.5" x2="11" y2="5"/><polygon points="11,5 18,7.5 11,10" fill="${terra}"/>`);
    }
    if (/amusement/.test(s)) {
      return svg(`<circle cx="12" cy="10.5" r="6.5" fill="${paper}"/><line x1="12" y1="4" x2="12" y2="17"/><line x1="5.5" y1="10.5" x2="18.5" y2="10.5"/><line x1="7.4" y1="5.9" x2="16.6" y2="15.1"/><line x1="16.6" y1="5.9" x2="7.4" y2="15.1"/><line x1="12" y1="10.5" x2="8.5" y2="20"/><line x1="12" y1="10.5" x2="15.5" y2="20"/><circle cx="12" cy="10.5" r="1.4" fill="${terra}"/><line x1="4" y1="20" x2="20" y2="20"/>`);
    }
    if (/gym|fitness|sports/.test(s)) {
      return svg(`<line x1="3" y1="12" x2="21" y2="12" stroke-width="1.2"/><rect x="5" y="7.5" width="2.5" height="9" fill="${slate}"/><rect x="16.5" y="7.5" width="2.5" height="9" fill="${slate}"/><rect x="7.5" y="9.5" width="1.6" height="5" fill="${ochre}"/><rect x="14.9" y="9.5" width="1.6" height="5" fill="${ochre}"/>`);
    }
    if (/racetrack/.test(s)) {
      return svg(`<rect x="3" y="6.5" width="18" height="11" rx="5.5" fill="${stone}"/><rect x="6" y="9.5" width="12" height="5" rx="2.5" fill="${sage}"/><line x1="12" y1="6.5" x2="12" y2="9.5" stroke="${paper}" stroke-dasharray="1.5,1.2"/>`);
    }
    if (/park \/ green|park\b/.test(s)) {
      return svg(`<line x1="3" y1="20" x2="21" y2="20"/><line x1="12" y1="20" x2="12" y2="13"/><circle cx="12" cy="9.5" r="5" fill="${sage}"/>`);
    }

    // Memorial & forensic
    if (/cemetery/.test(s)) {
      return svg(`<line x1="3" y1="20" x2="21" y2="20"/><path d="M7,20 V10 A5,5 0 0,1 17,10 V20 Z" fill="${stone}"/><line x1="10" y1="11" x2="14" y2="11"/><line x1="10.5" y1="13.5" x2="13.5" y2="13.5"/>`);
    }
    if (/morgue|forensic|funeral/.test(s)) {
      return svg(`<rect x="4" y="9" width="16" height="11" fill="${cream}"/><rect x="3" y="7" width="18" height="2" fill="${stone}"/><rect x="10" y="13" width="4" height="7" fill="${slate}"/><line x1="6.5" y1="12" x2="6.5" y2="14"/><line x1="17.5" y1="12" x2="17.5" y2="14"/><line x1="2.5" y1="20" x2="21.5" y2="20"/>`);
    }

    // Civic, education, culture
    if (/library/.test(s)) {
      return svg(`<rect x="4.5" y="5" width="4.2" height="14" fill="${slate}"/><rect x="9.7" y="6.5" width="4.4" height="12.5" fill="${terra}"/><rect x="15.1" y="4.5" width="4.2" height="14.5" fill="${ochre}"/><line x1="4.5" y1="8.5" x2="8.7" y2="8.5" stroke="${paper}"/><line x1="15.1" y1="15.5" x2="19.3" y2="15.5" stroke="${paper}"/><line x1="3" y1="19" x2="21" y2="19"/>`);
    }
    if (/cultural|entertainment|museum|historic/.test(s)) {
      return svg(`<polygon points="4,9 12,4 20,9" fill="${terra}"/><rect x="5" y="9" width="14" height="11" fill="${paper}"/><path d="M9.5,20 V14.5 A2.5,2.5 0 0,1 14.5,14.5 V20" fill="${slate}"/><line x1="3" y1="20" x2="21" y2="20"/>`);
    }
    if (/worship/.test(s)) {
      return svg(`<polygon points="6,11 12,6 18,11" fill="${mist}"/><rect x="6" y="11" width="12" height="9" fill="${paper}"/><line x1="12" y1="2.5" x2="12" y2="6"/><line x1="10.2" y1="4" x2="13.8" y2="4"/><rect x="10.5" y="15" width="3" height="5" fill="${ochre}"/>`);
    }
    if (/school|campus/.test(s)) {
      return svg(`<rect x="3" y="10" width="18" height="10" fill="${cream}"/><polygon points="9,10 12,6 15,10" fill="${terra}"/><circle cx="12" cy="11.5" r="1.4" fill="${paper}"/><rect x="5.5" y="13" width="2.5" height="3" fill="${slate}"/><rect x="16" y="13" width="2.5" height="3" fill="${slate}"/><rect x="10.8" y="15.5" width="2.4" height="4.5" fill="${stone}"/>`);
    }
    if (/civic|community|govt|courthouse/.test(s)) {
      return svg(`<polygon points="3,8.5 12,4 21,8.5" fill="${stone}"/><rect x="4" y="8.5" width="16" height="1.8" fill="${paper}"/><line x1="6.5" y1="10.3" x2="6.5" y2="18"/><line x1="10.2" y1="10.3" x2="10.2" y2="18"/><line x1="13.8" y1="10.3" x2="13.8" y2="18"/><line x1="17.5" y1="10.3" x2="17.5" y2="18"/><rect x="3.5" y="18" width="17" height="2" fill="${stone}"/>`);
    }

    // Mobile home & residential sub-spaces
    if (/mobile home|trailer/.test(s)) {
      return svg(`<rect x="4" y="9" width="17" height="8" fill="${cream}"/><line x1="4" y1="11.5" x2="21" y2="11.5" stroke="${terra}" stroke-width="1.2"/><rect x="6.5" y="12.8" width="3" height="2.4" fill="${slate}"/><rect x="11.5" y="12.8" width="3" height="2.4" fill="${ochre}"/><line x1="1.5" y1="16" x2="4" y2="16"/><line x1="6.5" y1="17" x2="6.5" y2="19.5"/><line x1="18.5" y1="17" x2="18.5" y2="19.5"/><line x1="2.5" y1="19.5" x2="21.5" y2="19.5"/>`);
    }
    if (/attic/.test(s)) {
      return svg(`<polygon points="3,18 12,5 21,18" fill="${cream}"/><circle cx="12" cy="13.2" r="2.6" fill="${ochre}"/><line x1="9.4" y1="13.2" x2="14.6" y2="13.2"/><line x1="12" y1="10.6" x2="12" y2="15.8"/>`);
    }
    if (/basement/.test(s)) {
      return svg(`<line x1="2.5" y1="9" x2="21.5" y2="9" stroke-width="1.2"/><rect x="4.5" y="9" width="15" height="10" fill="${stone}"/><polyline points="7,9 7,12 10,12 10,15 13,15 13,18" fill="none"/><rect x="15" y="11" width="2.5" height="2" fill="${slate}"/>`);
    }
    if (/garage/.test(s)) {
      return svg(`<rect x="4" y="6" width="16" height="14" fill="${cream}"/><rect x="6.5" y="10" width="11" height="10" fill="${mist}"/><line x1="6.5" y1="12.5" x2="17.5" y2="12.5"/><line x1="6.5" y1="15" x2="17.5" y2="15"/><line x1="6.5" y1="17.5" x2="17.5" y2="17.5"/>`);
    }
    if (/hallway|stairs|lobby/.test(s)) {
      return svg(`<polygon points="4,20 4,16 8,16 8,12 12,12 12,8 16,8 16,4 20,4 20,20" fill="${stone}"/>`);
    }
    if (/cabin|ranch|barn|adu/.test(s)) {
      return svg(`<polygon points="4,11 7,6.5 12,4.5 17,6.5 20,11 20,20 4,20" fill="${terra}"/><rect x="8.5" y="13" width="7" height="7" fill="${paper}"/><line x1="8.5" y1="13" x2="15.5" y2="20"/><line x1="15.5" y1="13" x2="8.5" y2="20"/>`);
    }
    if (/^yard|lawn|courtyard/.test(s)) {
      return svg(`<rect x="4" y="5" width="16" height="14" fill="${sage}"/><rect x="9" y="11" width="6" height="8" fill="${cream}"/><circle cx="15.5" cy="8.5" r="2.1" fill="${paper}"/>`);
    }
    if (/driveway|carport/.test(s)) {
      return svg(`<line x1="3" y1="19" x2="21" y2="19"/><rect x="4" y="7" width="16" height="2" fill="${stone}"/><line x1="6" y1="9" x2="6" y2="19"/><line x1="18" y1="9" x2="18" y2="19"/><rect x="9" y="13.5" width="6" height="3.5" fill="${slate}"/>`);
    }
    if (/residence|home|apt/.test(s)) {
      return svg(`<rect x="5" y="10.5" width="14" height="9.5" fill="${cream}"/><polygon points="3.5,10.5 12,4.5 20.5,10.5" fill="${sage}"/><rect x="10.5" y="14.5" width="3" height="5.5" fill="${ochre}"/><rect x="7" y="12.5" width="2.2" height="2.2" fill="${slate}"/><rect x="14.8" y="12.5" width="2.2" height="2.2" fill="${slate}"/>`);
    }

    // Medical & care
    if (/hyperbaric/.test(s)) {
      return svg(`<rect x="3" y="8" width="18" height="8" rx="4" fill="${mist}"/><circle cx="9.5" cy="12" r="2" fill="${paper}"/><circle cx="14.5" cy="12" r="2" fill="${paper}"/><line x1="7" y1="16" x2="7" y2="19"/><line x1="17" y1="16" x2="17" y2="19"/><line x1="4" y1="19" x2="20" y2="19"/>`);
    }
    if (/icu|critical care/.test(s)) {
      return svg(`<rect x="3.5" y="5.5" width="17" height="11.5" fill="${paper}"/><polyline points="5.5,11.5 8.5,11.5 10,8 12,14.5 13.8,10 15.2,11.5 18.5,11.5" fill="none" stroke="${terra}" stroke-width="1.2"/><line x1="9" y1="19.5" x2="15" y2="19.5"/><line x1="12" y1="17" x2="12" y2="19.5"/>`);
    }
    if (/ambulance/.test(s)) {
      return svg(`<rect x="3" y="8" width="12.5" height="9" fill="${paper}"/><polygon points="15.5,10.5 19.5,10.5 21,13.5 21,17 15.5,17" fill="${mist}"/><path d="M7.5,12.5h4M9.5,10.5v4" stroke="${terra}" stroke-width="1.4"/><circle cx="7.5" cy="17.5" r="1.7" fill="${ink}" stroke="none"/><circle cx="17.5" cy="17.5" r="1.7" fill="${ink}" stroke="none"/>`);
    }
    if (/\ber\b|trauma|clinic/.test(s)) {
      return svg(`<rect x="4" y="4" width="16" height="16" fill="${paper}"/><path d="M10.5,7.5h3v3h3v3h-3v3h-3v-3h-3v-3h3z" fill="${terra}" stroke="none"/>`);
    }
    if (/nursing|hospice|care/.test(s)) {
      return svg(`<rect x="4" y="9" width="16" height="11" fill="${paper}"/><rect x="3" y="7" width="18" height="2" fill="${sage}"/><rect x="6.5" y="12" width="2.5" height="2.5" fill="${mist}"/><rect x="15" y="12" width="2.5" height="2.5" fill="${mist}"/><rect x="10.5" y="14" width="3" height="6" fill="${ochre}"/>`);
    }
    if (/rehab|detox|treatment/.test(s)) {
      return svg(`<rect x="5" y="5" width="14" height="15" fill="${cream}"/><rect x="8.5" y="11" width="7" height="9" fill="${sage}"/><path d="M8.5,11 A3.5,3.5 0 0,1 15.5,11" fill="${paper}"/>`);
    }
    if (/hospital|medical/.test(s)) {
      return svg(`<rect x="5" y="4" width="14" height="16" fill="${paper}"/><rect x="4" y="4" width="16" height="2" fill="${mist}"/><path d="M10,10h4M12,8v4" stroke="${terra}" stroke-width="1.5"/><rect x="7.5" y="14.5" width="2.2" height="2.5" fill="${slate}"/><rect x="14.3" y="14.5" width="2.2" height="2.5" fill="${slate}"/><line x1="12" y1="16.5" x2="12" y2="20"/>`);
    }

    // Custodial & shelter
    if (/jail|police|custody/.test(s)) {
      return svg(`<rect x="4" y="4" width="16" height="16" fill="${stone}"/><line x1="8" y1="4" x2="8" y2="20"/><line x1="12" y1="4" x2="12" y2="20"/><line x1="16" y1="4" x2="16" y2="20"/>`);
    }
    if (/shelter|sro|transitional/.test(s)) {
      return svg(`<polygon points="3,10 12,5 21,10" fill="${ochre}"/><rect x="4.5" y="10" width="15" height="10" fill="${cream}"/><rect x="7" y="12.5" width="2.2" height="3" fill="${slate}"/><rect x="10.9" y="12.5" width="2.2" height="3" fill="${slate}"/><rect x="14.8" y="12.5" width="2.2" height="3" fill="${slate}"/>`);
    }
    if (/encamp|tent/.test(s)) {
      return svg(`<polygon points="12,5.5 20.5,19 3.5,19" fill="${ochre}"/><polygon points="12,11 15,19 9,19" fill="${terra}"/><line x1="2.5" y1="19" x2="21.5" y2="19"/>`);
    }
    if (/restroom|bathroom|sauna/.test(s)) {
      return svg(`<rect x="4" y="5" width="16" height="14" fill="${paper}"/><line x1="12" y1="5" x2="12" y2="19"/><circle cx="8" cy="9.5" r="1.3" fill="${slate}" stroke="none"/><line x1="8" y1="11.5" x2="8" y2="15.5" stroke="${slate}" stroke-width="1.3"/><circle cx="16" cy="9.5" r="1.3" fill="${terra}" stroke="none"/><polygon points="14.4,15.2 16,11.6 17.6,15.2" fill="${terra}" stroke="none"/>`);
    }

    // Transit & roads
    if (/aircraft|in flight/.test(s)) {
      return svg(`<path d="M12,3 L13.4,9.5 L20.5,13.5 L20.5,15.2 L13.4,13 L13.1,18.2 L15.5,19.8 L15.5,20.8 L12,19.8 L8.5,20.8 L8.5,19.8 L10.9,18.2 L10.6,13 L3.5,15.2 L3.5,13.5 L10.6,9.5 Z" fill="${slate}"/>`);
    }
    if (/airport|terminal/.test(s)) {
      return svg(`<line x1="2.5" y1="20" x2="21.5" y2="20"/><rect x="8.5" y="10" width="7" height="10" fill="${cream}"/><polygon points="6,6.5 18,6.5 16.5,10 7.5,10" fill="${mist}"/><line x1="12" y1="3" x2="12" y2="6.5"/><line x1="7" y1="8.2" x2="17" y2="8.2"/>`);
    }
    if (/\bbus\b/.test(s)) {
      return svg(`<line x1="3" y1="20" x2="21" y2="20"/><line x1="6.5" y1="20" x2="6.5" y2="7"/><rect x="5" y="6.5" width="13.5" height="2" fill="${slate}"/><rect x="10" y="11" width="7.5" height="4.5" fill="${cream}"/><circle cx="6.5" cy="5" r="1.4" fill="${ochre}"/>`);
    }
    if (/\brail\b|metro|tracks/.test(s)) {
      return svg(`<line x1="4" y1="19" x2="10" y2="5"/><line x1="20" y1="19" x2="14" y2="5"/><line x1="8.8" y1="8" x2="15.2" y2="8"/><line x1="7.4" y1="11.5" x2="16.6" y2="11.5"/><line x1="5.8" y1="15" x2="18.2" y2="15"/><line x1="4.4" y1="18.5" x2="19.6" y2="18.5"/>`);
    }
    if (/freeway|highway|ramp/.test(s)) {
      return svg(`<rect x="2.5" y="9" width="19" height="3" fill="${slate}"/><line x1="5" y1="10.5" x2="19" y2="10.5" stroke="${paper}" stroke-dasharray="2.2,2.2"/><rect x="7" y="12" width="2.4" height="7.5" fill="${stone}"/><rect x="14.6" y="12" width="2.4" height="7.5" fill="${stone}"/><line x1="2.5" y1="19.5" x2="21.5" y2="19.5"/>`);
    }
    if (/bridge|tunnel/.test(s)) {
      return svg(`<rect x="3" y="6.5" width="18" height="12.5" fill="${stone}"/><path d="M6.5,19 V14 A5.5,5.5 0 0,1 17.5,14 V19 Z" fill="${paper}"/><line x1="2.5" y1="19" x2="21.5" y2="19"/>`);
    }
    if (/intersection|crosswalk/.test(s)) {
      return svg(`<rect x="4" y="4" width="16" height="16" fill="${slate}"/><rect x="6.5" y="7" width="2" height="10" fill="${paper}" stroke="none"/><rect x="11" y="7" width="2" height="10" fill="${paper}" stroke="none"/><rect x="15.5" y="7" width="2" height="10" fill="${paper}" stroke="none"/>`);
    }
    if (/sidewalk|walkway|bench/.test(s)) {
      return svg(`<line x1="2.5" y1="19" x2="21.5" y2="19"/><rect x="4.5" y="10" width="15" height="3" fill="${terra}"/><line x1="4.5" y1="14.5" x2="19.5" y2="14.5" stroke-width="1.3"/><line x1="6.5" y1="13" x2="6.5" y2="19"/><line x1="17.5" y1="13" x2="17.5" y2="19"/>`);
    }
    if (/alley/.test(s)) {
      return svg(`<polygon points="3,4 9.5,9 9.5,19 3,20" fill="${stone}"/><polygon points="21,4 14.5,9 14.5,19 21,20" fill="${cream}"/><rect x="9.5" y="9" width="5" height="10" fill="${mist}"/><line x1="2.5" y1="20" x2="21.5" y2="20"/>`);
    }
    if (/parking/.test(s)) {
      return svg(`<rect x="4" y="4" width="16" height="16" fill="${paper}"/><path d="M9,16.5 V7.5 H13.2 A2.4,2.4 0 0,1 13.2,12.3 H9" stroke="${slate}" stroke-width="1.7" fill="none"/>`);
    }
    if (/vehicle|\brv\b|\bauto\b/.test(s)) {
      return svg(`<path d="M4,13.5 L6.8,9 H16 L18.5,13.5 H20.5 V17 H3.5 V13.5 Z" fill="${slate}"/><polygon points="7.5,10 15.2,10 17,13 6.2,13" fill="${paper}"/><circle cx="7.5" cy="17.2" r="1.7" fill="${ink}" stroke="none"/><circle cx="16.5" cy="17.2" r="1.7" fill="${ink}" stroke="none"/>`);
    }
    if (/gas station/.test(s)) {
      return svg(`<rect x="4" y="5.5" width="16" height="2.4" fill="${terra}"/><rect x="8.5" y="11" width="7" height="8.5" fill="${cream}"/><rect x="10" y="12.5" width="4" height="2.5" fill="${slate}"/><line x1="6" y1="7.9" x2="6" y2="19.5"/><line x1="18" y1="7.9" x2="18" y2="19.5"/><line x1="2.5" y1="19.5" x2="21.5" y2="19.5"/>`);
    }
    if (/street|road/.test(s)) {
      return svg(`<polygon points="4,19.5 9.5,5 14.5,5 20,19.5" fill="${slate}"/><line x1="12" y1="6.5" x2="12" y2="18.5" stroke="${paper}" stroke-dasharray="2,2"/><line x1="2.5" y1="19.5" x2="21.5" y2="19.5"/>`);
    }

    // Water & wild
    if (/\bship\b|boat|vessel/.test(s)) {
      return svg(`<rect x="8.5" y="7.5" width="7" height="5" fill="${paper}"/><rect x="11" y="5" width="2" height="2.5" fill="${terra}"/><polygon points="3.5,12.5 20.5,12.5 18.2,17.5 5.8,17.5" fill="${slate}"/><line x1="2.5" y1="19.2" x2="21.5" y2="19.2"/>`);
    }
    if (/ocean|open water/.test(s)) {
      return svg(`<rect x="3.5" y="5" width="17" height="14" fill="${slate}"/><path d="M3.5,10.5 Q7.7,8.5 12,10.5 T20.5,10.5" stroke="${paper}" fill="none"/><path d="M3.5,14.5 Q7.7,12.5 12,14.5 T20.5,14.5" stroke="${mist}" fill="none"/>`);
    }
    if (/beach|shoreline/.test(s)) {
      return svg(`<rect x="3.5" y="5" width="17" height="14" fill="${paper}"/><rect x="3.5" y="13.5" width="17" height="5.5" fill="${ochre}"/><line x1="3.5" y1="13.5" x2="20.5" y2="13.5" stroke="${slate}" stroke-width="1.3"/><line x1="3.5" y1="11.2" x2="14" y2="11.2" stroke="${slate}"/>`);
    }
    if (/pier|jetty/.test(s)) {
      return svg(`<rect x="3" y="9" width="18" height="2.2" fill="${stone}"/><line x1="5.5" y1="11.2" x2="5.5" y2="18.5"/><line x1="10" y1="11.2" x2="10" y2="18.5"/><line x1="14" y1="11.2" x2="14" y2="18.5"/><line x1="18.5" y1="11.2" x2="18.5" y2="18.5"/><line x1="2.5" y1="16.5" x2="21.5" y2="16.5" stroke="${slate}" stroke-width="1.2"/>`);
    }
    if (/harbor|marina|dock/.test(s)) {
      return svg(`<line x1="2.5" y1="17.5" x2="21.5" y2="17.5" stroke="${slate}" stroke-width="1.2"/><rect x="9.5" y="6.5" width="5" height="11" fill="${stone}"/><rect x="8" y="6.5" width="8" height="2" fill="${terra}"/>`);
    }
    if (/river/.test(s)) {
      return svg(`<rect x="3.5" y="4.5" width="17" height="15" fill="${cream}"/><path d="M9.5,4.5 C9.5,9.5 14.5,10 14.5,14.5 C14.5,17 13,18.5 12,19.5" stroke="${slate}" stroke-width="3.2" fill="none"/>`);
    }
    if (/aqueduct|lake|canal/.test(s)) {
      return svg(`<polygon points="3,7 6.5,7 8.5,16 15.5,16 17.5,7 21,7 21,19 3,19" fill="${stone}"/><polygon points="7.5,11.5 16.5,11.5 15.5,16 8.5,16" fill="${slate}" stroke="none"/>`);
    }
    if (/flood|wash|drain/.test(s)) {
      return svg(`<rect x="4" y="6" width="16" height="12" fill="${stone}"/><line x1="8" y1="6" x2="8" y2="18"/><line x1="12" y1="6" x2="12" y2="18"/><line x1="16" y1="6" x2="16" y2="18"/>`);
    }
    if (/pool|hot tub/.test(s)) {
      return svg(`<rect x="3.5" y="7" width="17" height="10" fill="${mist}"/><rect x="5.5" y="9" width="13" height="6" fill="${slate}"/><line x1="7.5" y1="12" x2="16.5" y2="12" stroke="${paper}" stroke-dasharray="2.5,2"/>`);
    }
    if (/campground|campsite/.test(s)) {
      return svg(`<line x1="2.5" y1="19" x2="21.5" y2="19"/><polygon points="4.5,19 9.5,11 14.5,19" fill="${ochre}"/><polygon points="14.5,19 17.5,9.5 20.5,19" fill="${sage}"/>`);
    }
    if (/mountain|cliff/.test(s)) {
      return svg(`<line x1="2.5" y1="19" x2="21.5" y2="19"/><polygon points="3.5,19 12,5.5 20.5,19" fill="${sage}"/><line x1="12" y1="5.5" x2="14.5" y2="19" stroke="${paper}"/>`);
    }
    if (/canyon|ravine/.test(s)) {
      return svg(`<polygon points="3,5 10,19 3,19" fill="${stone}"/><polygon points="21,5 14,19 21,19" fill="${terra}"/><line x1="3" y1="19" x2="21" y2="19"/>`);
    }
    if (/hillside|embankment/.test(s)) {
      return svg(`<polygon points="3,19 21,8 21,19" fill="${sage}"/><line x1="8" y1="19" x2="17" y2="13.5" stroke="${paper}"/><line x1="13" y1="19" x2="21" y2="14" stroke="${paper}"/>`);
    }
    if (/trail|bike path/.test(s)) {
      return svg(`<rect x="3.5" y="4.5" width="17" height="15" fill="${cream}"/><path d="M7,17.5 C7,12 17,12 17,6.5" stroke="${terra}" stroke-width="1.3" stroke-dasharray="2.2,1.8" fill="none"/>`);
    }
    if (/vegetation|tree|planter/.test(s)) {
      return svg(`<rect x="7" y="15" width="10" height="4.5" fill="${terra}"/><line x1="12" y1="15" x2="12" y2="11"/><circle cx="12" cy="8.5" r="4" fill="${sage}"/>`);
    }
    if (/field|brush|greenbelt|desert/.test(s)) {
      return svg(`<rect x="3.5" y="5" width="17" height="14" fill="${cream}"/><line x1="3.5" y1="14" x2="20.5" y2="14" stroke="${sage}" stroke-width="1.4"/><line x1="7" y1="14" x2="7" y2="10.5"/><line x1="12" y1="14" x2="12" y2="9.5"/><line x1="17" y1="14" x2="17" y2="11"/>`);
    }

    // Commercial & lodging
    if (/motel/.test(s)) {
      return svg(`<rect x="3" y="11" width="18" height="8" fill="${cream}"/><rect x="3" y="9" width="18" height="2" fill="${terra}"/><rect x="5.5" y="13.5" width="2.4" height="5.5" fill="${slate}"/><rect x="10.8" y="13.5" width="2.4" height="5.5" fill="${ochre}"/><rect x="16.1" y="13.5" width="2.4" height="5.5" fill="${slate}"/><rect x="15" y="5" width="5" height="2.6" fill="${ochre}"/><line x1="17.5" y1="7.6" x2="17.5" y2="9"/>`);
    }
    if (/hotel|airbnb|lodg/.test(s)) {
      return svg(`<rect x="6" y="4" width="12" height="16" fill="${cream}"/><rect x="8.5" y="6.5" width="2.3" height="2.2" fill="${slate}"/><rect x="13.2" y="6.5" width="2.3" height="2.2" fill="${slate}"/><rect x="8.5" y="10.5" width="2.3" height="2.2" fill="${ochre}"/><rect x="13.2" y="10.5" width="2.3" height="2.2" fill="${slate}"/><rect x="10.5" y="15" width="3" height="5" fill="${terra}"/>`);
    }
    if (/bar|restaurant|cafe/.test(s)) {
      return svg(`<rect x="4" y="10" width="16" height="10" fill="${paper}"/><polygon points="3,10 4.5,6 19.5,6 21,10" fill="${terra}"/><line x1="9" y1="6" x2="8.5" y2="10" stroke="${paper}"/><line x1="15" y1="6" x2="15.5" y2="10" stroke="${paper}"/><rect x="7" y="12.5" width="5.5" height="4.5" fill="${ochre}"/><rect x="14.5" y="13" width="3" height="7" fill="${slate}"/>`);
    }
    if (/store|office|business/.test(s) || /commercial/.test(z)) {
      return svg(`<rect x="4" y="6.5" width="16" height="13.5" fill="${cream}"/><rect x="4" y="6.5" width="16" height="3" fill="${slate}"/><rect x="6.5" y="12" width="6.5" height="5" fill="${paper}"/><rect x="15" y="12" width="2.5" height="8" fill="${ochre}"/>`);
    }

    // Industrial & vacant
    if (/cargo|shipping container/.test(s)) {
      return svg(`<rect x="3" y="7" width="18" height="10" fill="${terra}"/><line x1="6.6" y1="7" x2="6.6" y2="17" stroke="${paper}"/><line x1="10.2" y1="7" x2="10.2" y2="17" stroke="${paper}"/><line x1="13.8" y1="7" x2="13.8" y2="17" stroke="${paper}"/><line x1="17.4" y1="7" x2="17.4" y2="17" stroke="${paper}"/>`);
    }
    if (/construction/.test(s)) {
      return svg(`<line x1="3" y1="20" x2="21" y2="20"/><line x1="8" y1="20" x2="8" y2="5"/><line x1="4.5" y1="7" x2="19.5" y2="7" stroke-width="1.2"/><line x1="8" y1="5" x2="16" y2="7"/><line x1="16.5" y1="7" x2="16.5" y2="12"/><rect x="15" y="12" width="3" height="2.4" fill="${ochre}"/>`);
    }
    if (/warehouse|storage|shed/.test(s)) {
      return svg(`<polygon points="3,10 12,6 21,10 21,20 3,20" fill="${stone}"/><rect x="7" y="12" width="10" height="8" fill="${paper}"/><line x1="7" y1="14.7" x2="17" y2="14.7"/><line x1="7" y1="17.3" x2="17" y2="17.3"/>`);
    }
    if (/junkyard|tow yard|bin/.test(s)) {
      return svg(`<rect x="5" y="8" width="14" height="11" fill="${stone}"/><rect x="4" y="6" width="16" height="2" fill="${slate}"/><line x1="9" y1="10.5" x2="9" y2="16.5"/><line x1="12" y1="10.5" x2="12" y2="16.5"/><line x1="15" y1="10.5" x2="15" y2="16.5"/>`);
    }
    if (/vacant|abandoned|dirt lot/.test(s)) {
      return svg(`<rect x="4.5" y="5.5" width="15" height="13" fill="${cream}" stroke-dasharray="2.4,2"/>`);
    }
    if (/infrastructure|rooftop|utility/.test(s)) {
      return svg(`<line x1="3" y1="20" x2="21" y2="20"/><line x1="8.5" y1="20" x2="11" y2="5"/><line x1="15.5" y1="20" x2="13" y2="5"/><line x1="6.5" y1="8.5" x2="17.5" y2="8.5"/><line x1="9.2" y1="14.5" x2="14.8" y2="14.5"/>`);
    }
    if (/industrial|workplace|shop/.test(s) || /industrial/.test(z)) {
      return svg(`<rect x="14.5" y="4" width="3" height="8" fill="${stone}"/><polygon points="3.5,20 3.5,11 9.5,8.5 9.5,11 15.5,8.5 15.5,11 20.5,11 20.5,20" fill="${cream}"/><rect x="6.5" y="14.5" width="3" height="5.5" fill="${slate}"/><rect x="13" y="14" width="4" height="2.6" fill="${ochre}"/>`);
    }

    return svg(`<rect x="5" y="5" width="14" height="14" fill="${cream}"/><circle cx="12" cy="12" r="2.2" fill="${terra}" stroke="none"/>`);
  }

  /* ==========================================================================
     Columnar Unpack & Fast Grouping (handles 185k rows in ~25ms!)
     ========================================================================== */
  function buildCohortIndices() {
    const b = state.bundle;
    const n = b.id.length;
    const cohort = state.cohort;
    const ym = b.ym;
    const out = [];

    for (let i = 0; i < n; i++) {
      if (cohort !== "all") {
        const y = yearOf(ym[i]);
        if (cohort === "2020s" && y < 2020) continue;
        if (cohort === "2010s" && (y < 2010 || y > 2019)) continue;
        if (cohort === "pre2010" && (y === 0 || y >= 2010)) continue;
      }
      out.push(i);
    }

    state.cohortRows = out;
    state.totalRows = out.length;
    state.baseline = {
      count: out.length,
      ageStats: computeAgeStatsFromIndices(out),
    };
  }

  function buildGroups() {
    const b = state.bundle;
    const isRaw = state.mode === "raw";
    const labels = isRaw ? b.rawPlaces : b.places;
    const col = isRaw ? b.r : b.p;
    const zCol = b.z;
    const zNames = b.zones;
    const cRows = state.cohortRows;

    const bucketRows = new Array(labels.length);
    const bucketZone = new Array(labels.length);

    for (let k = 0; k < cRows.length; k++) {
      const i = cRows[k];
      const gi = col[i];
      if (!bucketRows[gi]) {
        bucketRows[gi] = [];
        bucketZone[gi] = new Int32Array(zNames.length);
      }
      bucketRows[gi].push(i);
      bucketZone[gi][zCol[i]]++;
    }

    const totalN = Math.max(1, cRows.length);
    const maxBits = Math.log2(totalN);
    const list = [];

    for (let gi = 0; gi < labels.length; gi++) {
      const rows = bucketRows[gi];
      if (!rows || !rows.length) continue;
      const zc = bucketZone[gi];
      let bestZ = 0, bestC = -1;
      for (let zi = 0; zi < zc.length; zi++) {
        if (zc[zi] > bestC) { bestC = zc[zi]; bestZ = zi; }
      }
      const count = rows.length;
      const key = labels[gi];
      list.push({
        key,
        label: key,
        zone: zNames[bestZ],
        count,
        share: (count / totalN) * 100,
        tier: rarityTier(count),
        rarityScore: Math.min(100, Math.round((Math.log2(totalN / count) / maxBits) * 100)),
        ageStats: null, // lazy computed for large raw mode, instant computed for canonical or median sort!
        rowIndices: rows,
      });
    }

    // Fast median compute for canonical mode (only ~65 groups -> ~10ms total!)
    // For raw mode (>1,000 groups), compute lazily or when sorting by age.
    const computeAllAges = list.length <= 250 || state.sort === "age_asc" || state.sort === "age_desc";
    if (computeAllAges) {
      for (let i = 0; i < list.length; i++) {
        list[i].ageStats = computeAgeStatsFromIndices(list[i].rowIndices);
      }
    }

    list.sort((a, b2) => b2.count - a.count || a.label.localeCompare(b2.label));
    for (let i = 0; i < list.length; i++) list[i].rank = i + 1;

    state.groups = list;
    state.groupMap = new Map(list.map((g) => [g.key, g]));

    const zCounts = new Map();
    for (let i = 0; i < list.length; i++) {
      const g = list[i];
      zCounts.set(g.zone, (zCounts.get(g.zone) || 0) + g.count);
    }
    const prevZone = state.zone;
    const zOpts = ['<option value="all">All zones</option>'];
    Array.from(zCounts.entries()).sort((a, b2) => b2[1] - a[1]).forEach(([z, c]) => {
      zOpts.push(`<option value="${esc(z)}"${prevZone === z ? " selected" : ""}>${esc(z)} (${fmtNum(c)})</option>`);
    });
    els.zoneFilter.innerHTML = zOpts.join("");
    if (prevZone !== "all" && !zCounts.has(prevZone)) {
      state.zone = "all";
      els.zoneFilter.value = "all";
    }
  }

  function ensureAgeStats(g) {
    if (!g.ageStats) g.ageStats = computeAgeStatsFromIndices(g.rowIndices);
    return g.ageStats;
  }

  function applyFilters() {
    const q = state.search.trim().toLowerCase();
    const b = state.bundle;
    const rawPlaces = b.rawPlaces;
    const rCol = b.r;

    const out = state.groups.filter((g) => {
      if (state.zone !== "all" && g.zone !== state.zone) return false;
      if (state.tier === "rare") {
        if (g.count > 15) return false;
      } else if (state.tier !== "all" && g.tier !== state.tier) {
        return false;
      }
      if (q) {
        if (g.label.toLowerCase().includes(q) || g.zone.toLowerCase().includes(q)) return true;
        if (state.mode === "canonical") {
          const ri = g.rowIndices;
          for (let i = 0; i < Math.min(ri.length, 4000); i++) {
            if (rawPlaces[rCol[ri[i]]].toLowerCase().includes(q)) return true;
          }
        }
        return false;
      }
      return true;
    });

    const sort = state.sort;
    if (sort === "age_asc" || sort === "age_desc") {
      for (let i = 0; i < out.length; i++) ensureAgeStats(out[i]);
    }
    out.sort((a, b2) => {
      if (sort === "count_desc") return b2.count - a.count || a.label.localeCompare(b2.label);
      if (sort === "count_asc") return a.count - b2.count || a.label.localeCompare(b2.label);
      if (sort === "age_asc") return (ensureAgeStats(a).median ?? 999) - (ensureAgeStats(b2).median ?? 999) || b2.count - a.count;
      if (sort === "age_desc") return (ensureAgeStats(b2).median ?? -1) - (ensureAgeStats(a).median ?? -1) || b2.count - a.count;
      return a.label.localeCompare(b2.label);
    });

    state.filteredGroups = out;

    if (!state.selectedKey || !state.groupMap.has(state.selectedKey)) {
      const street = state.groups.find((g) => /^street\b/i.test(g.label)) || state.groups.find((g) => /street/i.test(g.label));
      state.selectedKey = street ? street.key : (out[0] ? out[0].key : (state.groups[0] ? state.groups[0].key : null));
    }
  }

  /* ==========================================================================
     Tooltip
     ========================================================================== */
  function showTooltip(evt, html) {
    els.tooltip.innerHTML = html;
    els.tooltip.classList.add("visible");
    els.tooltip.setAttribute("aria-hidden", "false");
    moveTooltip(evt);
  }
  function moveTooltip(evt) {
    if (!els.tooltip.classList.contains("visible")) return;
    const pad = 12;
    let x = evt.clientX + pad, y = evt.clientY + pad;
    const rect = els.tooltip.getBoundingClientRect();
    if (x + rect.width > window.innerWidth - 10) x = evt.clientX - rect.width - pad;
    if (y + rect.height > window.innerHeight - 10) y = evt.clientY - rect.height - pad;
    els.tooltip.style.left = `${Math.max(8, x)}px`;
    els.tooltip.style.top = `${Math.max(8, y)}px`;
  }
  function hideTooltip() {
    els.tooltip.classList.remove("visible");
    els.tooltip.setAttribute("aria-hidden", "true");
  }

  /* ==========================================================================
     Renderers
     ========================================================================== */
  function archiveEndYear() {
    const meta = state.bundle && state.bundle.meta;
    const y = meta && meta.dateMax ? Number(String(meta.dateMax).slice(0, 4)) : 0;
    return y >= 2026 ? y : 2026;
  }

  function formatIsoDate(iso, withTime) {
    if (!iso) return "—";
    const s = String(iso);
    // Avoid timezone shift on plain YYYY-MM-DD strings
    const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T12:00:00Z`) : new Date(s);
    if (isNaN(d.getTime())) return s.slice(0, 10);
    const datePart = d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
    if (!withTime) return datePart;
    const hh = String(d.getUTCHours()).padStart(2, "0");
    const mm = String(d.getUTCMinutes()).padStart(2, "0");
    return `${datePart} (${hh}:${mm} UTC)`;
  }

  function eraLabel() {
    const endY = archiveEndYear();
    if (state.cohort === "2020s") return `2020–${String(endY).slice(2)}`;
    if (state.cohort === "2010s") return "2010–19";
    if (state.cohort === "pre2010") return "pre-2010";
    return `1941–${endY}`;
  }

  function renderHeader() {
    const meta = state.bundle.meta;
    const endY = archiveEndYear();
    const minY = meta.dateMin ? meta.dateMin.slice(0, 4) : "1941";
    const eraLbl = eraLabel();
    const recentBtn = document.querySelector('[data-cohort="2020s"]');
    if (recentBtn) recentBtn.textContent = `2020–${String(endY).slice(2)}`;
    if (els.recordsEraSelect) {
      const opt = els.recordsEraSelect.querySelector('option[value="2020s"]');
      if (opt) opt.textContent = `2020–${String(endY).slice(2)}`;
    }
    els.metaSubLine.textContent = `LA County · ${fmtNum(state.totalRows)} deaths brought to the Medical Examiner (${eraLbl})`;
    els.railAllCount.textContent = `(${fmtNum(state.groups.length)})`;
    els.railRareCount.textContent = `(${fmtNum(state.groups.filter((g) => g.count <= 15).length)})`;
    if (els.modeCanonicalBtn) els.modeCanonicalBtn.textContent = `Grouped (${meta.uniqueCanonicalPlaces})`;
    if (els.modeRawBtn) els.modeRawBtn.textContent = `Raw Entries (${fmtNum(meta.uniqueRawPlaces)})`;
    if (meta.fetchedAt) {
      const scopeNote = state.cohort === "all"
        ? `${fmtNum(meta.sampleCount)} unique anonymized records, ${minY}–${endY}`
        : `Showing ${fmtNum(state.totalRows)} ${eraLbl} records of ${fmtNum(meta.sampleCount)} total (${minY}–${endY})`;
      const accessed = formatIsoDate(meta.fetchedAt, false);
      const accessedFull = formatIsoDate(meta.fetchedAt, true);
      const latestCase = meta.dateMax ? formatIsoDate(meta.dateMax, false) : "";
      const cadenceNote = meta.updateSchedule === "monthly" ? " · Refreshed monthly" : "";
      const caseNote = latestCase ? ` (cases through ${latestCase})` : "";

      if (els.lastPullLabel) els.lastPullLabel.textContent = `Pulled ${accessed}`;
      if (els.lastPullBtn) {
        els.lastPullBtn.title = `Last pulled ${accessedFull}${caseNote} · Refreshed monthly (click for details)`;
      }
      els.footerSource.textContent =
        `LA County Medical Examiner public archive (${scopeNote}) · Names removed · Last pulled ${accessed}${caseNote}${cadenceNote}.`;

      // Keep About tab freshness box and headline counts synchronized with monthly pulls
      const elSample = $("aboutSampleCount");
      if (elSample) elSample.textContent = `${fmtNum(meta.sampleCount)} anonymized public records (${minY}–${endY})`;
      const elTotal = $("aboutTotalCount");
      if (elTotal && meta.archiveTotalRecords) elTotal.textContent = fmtNum(meta.archiveTotalRecords);
      const elExcl = $("aboutExcludedCount");
      if (elExcl && meta.excludedUnspecifiedCount != null) elExcl.textContent = fmtNum(meta.excludedUnspecifiedCount);
      const elAtlas = $("aboutAtlasCount");
      if (elAtlas) elAtlas.textContent = fmtNum(meta.sampleCount);
      const elPulled = $("freshLastPulled");
      if (elPulled) elPulled.textContent = accessed;
      const elDateMax = $("freshDateMax");
      if (elDateMax) elDateMax.textContent = latestCase || "—";
      const elSchedule = $("freshSchedule");
      if (elSchedule) elSchedule.textContent = meta.updateSchedule === "monthly" ? "Monthly (1st)" : "Manual";
      const elNote = $("freshNote");
      if (elNote) {
        const added = Number(meta.lastPullAdded || 0);
        const updated = Number(meta.lastPullUpdated || 0);
        const pages = Number(meta.lastPullPages || 0);
        if (pages > 0) {
          const deltaBits = [];
          if (added > 0) deltaBits.push(`added ${fmtNum(added)} new record${added === 1 ? "" : "s"}`);
          if (updated > 0) deltaBits.push(`updated ${fmtNum(updated)}`);
          const deltaStr = deltaBits.length ? deltaBits.join(" and ") : "confirmed no new changes";
          elNote.textContent = `Most recent pull checked ${pages} recent page${pages === 1 ? "" : "s"} on ${accessedFull} and ${deltaStr}.`;
        } else {
          elNote.textContent = `Most recent pull completed ${accessedFull}. Refreshed monthly using a small incremental query of recent records.`;
        }
      }
    }
  }

  function renderList() {
    const list = state.filteredGroups;
    const cap = Math.min(list.length, 450);
    els.railFoot.innerHTML = list.length > cap
      ? `Showing ${cap} of ${fmtNum(list.length)} — refine search`
      : `<span class="hint-desktop">Use &uarr;/&darr; to browse &middot; R for somewhere rare</span><span class="hint-touch">Tap any place to explore</span>`;

    if (!list.length) {
      els.locationList.innerHTML = `<div class="empty-state">No matching places.</div>`;
      return;
    }

    // Roving tabindex: only the selected visible option (or first option) sits in the Tab order
    const hasSel = list.slice(0, cap).some((g) => g.key === state.selectedKey);
    const out = [];
    for (let i = 0; i < cap; i++) {
      const g = list[i];
      const isSel = g.key === state.selectedKey;
      const tabIdx = (isSel || (!hasSel && i === 0)) ? "0" : "-1";
      const isRaw = state.mode === "raw";
      out.push(
        `<button type="button" class="loc-row${isSel ? " selected" : ""}${isRaw ? " is-raw" : ""}" role="option" aria-selected="${isSel ? "true" : "false"}" tabindex="${tabIdx}" data-key="${esc(g.key)}">` +
          `<span class="iso-tile" aria-hidden="true">${getIsoIcon(g.label, g.zone)}</span>` +
          `<span class="loc-name" title="${esc(g.label)}">${esc(shortLabel(g.label))}</span>` +
          `<span class="loc-count">${fmtNum(g.count)}</span>` +
        `</button>`
      );
    }
    els.locationList.innerHTML = out.join("");
  }

  function buildInsightSentence(g) {
    const st = ensureAgeStats(g);
    const shareStr = g.share < 0.01 ? "<0.01%" : (g.share < 0.1 ? `${g.share.toFixed(2)}%` : `${g.share.toFixed(1)}%`);
    const deathWord = g.count === 1 ? "death" : "deaths";
    const cohortPhrase = state.cohort === "all" ? "of archive" : `of ${eraLabel()}`;
    const basePhrase = state.cohort === "all" ? "county baseline" : `${eraLabel()} county baseline`;
    let sent = `<strong>${fmtNum(g.count)}</strong> ${deathWord} (${shareStr} ${cohortPhrase}).`;

    const ageLabel = st.n === 1 ? "Age" : "Median age";
    const baseMed = state.baseline.ageStats.median;
    if (st.median != null && baseMed != null) {
      const diff = Math.round(st.median - baseMed);
      if (Math.abs(diff) <= 1) {
        sent += ` ${ageLabel} <strong>${Math.round(st.median)}</strong>, matching the ${basePhrase} (${Math.round(baseMed)}).`;
      } else if (diff < 0) {
        sent += ` ${ageLabel} <strong>${Math.round(st.median)}</strong> &mdash; <span class="accent-terra">${Math.abs(diff)} years younger</span> than the ${basePhrase} of ${Math.round(baseMed)}.`;
      } else {
        sent += ` ${ageLabel} <strong>${Math.round(st.median)}</strong> &mdash; <span class="accent-slate">${diff} years older</span> than the ${basePhrase} of ${Math.round(baseMed)}.`;
      }
    } else if (st.median != null) {
      sent += ` ${ageLabel} <strong>${Math.round(st.median)}</strong>.`;
    } else {
      sent += ` No recorded ages.`;
    }
    if (g.count <= 2) sent += ` One of the rarest entries in this view.`;
    return sent;
  }

  function renderActiveSite() {
    const g = state.groupMap.get(state.selectedKey);
    if (!g) {
      els.heroTitle.textContent = "No place selected";
      els.heroSentence.textContent = "";
      return;
    }

    const b = state.bundle;
    const st = ensureAgeStats(g);
    if (state.mode === "raw") {
      els.heroEyebrow.innerHTML = `Rank #${g.rank} of ${fmtNum(state.groups.length)} &middot; ${esc(g.zone)} <button type="button" class="eyebrow-exit-btn" id="eyebrowBackGroupedBtn">73 places &hookleftarrow;</button>`;
      const backBtn = $("eyebrowBackGroupedBtn");
      if (backBtn) {
        backBtn.addEventListener("click", () => {
          state.mode = "canonical"; state.selectedKey = null; state.rawFilter = null;
          buildGroups(); applyFilters(); syncUI(); renderAll(false);
        });
      }
    } else {
      els.heroEyebrow.textContent = `Rank #${g.rank} of ${fmtNum(state.groups.length)} · ${g.zone}`;
    }

    els.heroTitle.textContent = shortLabel(g.label);
    els.heroSentence.innerHTML = buildInsightSentence(g);

    els.factIqr.textContent = st.n === 1 && st.median != null
      ? `Age ${Math.round(st.median)} (single case)`
      : (st.p25 != null && st.p75 != null ? `${Math.round(st.p25)}–${Math.round(st.p75)} yrs` : "—");
    els.factRange.textContent = st.min != null && st.max != null
      ? (st.min === st.max ? `Age ${st.min}` : `${st.min}–${st.max} yrs`)
      : "—";
    els.factRarity.textContent = g.count === 1 ? "Singular (1)" : `1 in ${fmtNum(Math.round(state.totalRows / g.count))}`;

    const mCounts = new Array(12).fill(0);
    const yCounts = new Map();
    const ymCol = b.ym;
    const ri = g.rowIndices;
    for (let k = 0; k < ri.length; k++) {
      const v = ymCol[ri[k]];
      if (v > 0) {
        const m = monthOf(v);
        const y = yearOf(v);
        if (m >= 1 && m <= 12) mCounts[m - 1]++;
        if (y >= 1995) yCounts.set(y, (yCounts.get(y) || 0) + 1);
      }
    }
    const peakM = Math.max(...mCounts);
    els.factPeakMonth.textContent = peakM > 0 ? `${MONTH_FULL[mCounts.indexOf(peakM)]} (${fmtNum(peakM)})` : "—";

    els.ageLegendActive.textContent = `${shortLabel(g.label)} (n=${fmtNum(st.n)})`;
    if (els.ageLegendBaseline) {
      const baseLbl = state.cohort === "all" ? "County baseline" : `County baseline (${eraLabel()})`;
      els.ageLegendBaseline.textContent = state.ageMode === "count" ? `${baseLbl}, scaled to place n` : baseLbl;
    }
    els.ageKnownMeta.textContent = st.n === g.count
      ? `${fmtNum(st.n)} ${st.n === 1 ? "age" : "ages"}`
      : `${fmtNum(st.n)} of ${fmtNum(g.count)} with age`;

    renderAgeChart(g, st);
    renderSpectrumChart(g);
    renderTimePanel(g, mCounts, yCounts);
    renderRecords(g);
  }

  function niceAxisMax(rawMax) {
    if (rawMax <= 4) return 4;
    const rawStep = rawMax / 4;
    const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
    const norm = rawStep / mag;
    const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
    return Math.ceil(rawMax / step) * step;
  }

  function showTooltipAtEl(el, html) {
    if (!els.tooltip || !el) return;
    const r = el.getBoundingClientRect();
    els.tooltip.innerHTML = html;
    els.tooltip.classList.add("visible");
    els.tooltip.setAttribute("aria-hidden", "false");
    if (r.width === 0 && r.height === 0) {
      els.tooltip.style.left = "16px";
      els.tooltip.style.top = "16px";
      return;
    }
    const cx = Math.min(window.innerWidth - 20, Math.max(12, r.left + r.width / 2));
    const cy = Math.min(window.innerHeight - 20, Math.max(24, r.top));
    moveTooltip({ clientX: cx, clientY: cy });
  }

  function renderAgeChart(g, st) {
    const W = 680, H = 242;
    const pad = { top: 38, right: 18, bottom: 32, left: 48 };
    const cw = W - pad.left - pad.right;
    const ch = H - pad.top - pad.bottom;

    const gBins = st.bins;
    const gN = Math.max(1, st.n);
    const bBins = state.baseline.ageStats.bins;
    const bN = Math.max(1, state.baseline.ageStats.n);
    const isPct = state.ageMode === "pct";

    const gVals = gBins.map((c) => (isPct ? (c / gN) * 100 : c));
    const bVals = bBins.map((c) => (isPct ? (c / bN) * 100 : (c / bN) * gN));
    const rawMax = Math.max(1, ...gVals, ...bVals) * 1.18;
    const maxVal = isPct ? Math.min(100, niceAxisMax(rawMax)) : niceAxisMax(rawMax);

    const stepW = cw / AGE_BINS.length;
    const barW = stepW * 0.64;
    const yOf = (v) => pad.top + ch - (v / maxVal) * ch;
    const xC = (i) => pad.left + stepW * i + stepW / 2;

    const parts = [
      `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Age at death distribution for ${esc(g.label)} compared with county baseline">`,
      `<title>Age at death distribution for ${esc(g.label)} (median ${st.median != null ? Math.round(st.median) : "unknown"})</title>`,
    ];
    for (let t = 0; t <= 4; t++) {
      const val = (maxVal / 4) * t;
      const y = yOf(val);
      const lbl = isPct ? `${Math.abs(val - Math.round(val)) < 0.05 ? Math.round(val) : val.toFixed(1)}%` : fmtNum(Math.round(val));
      parts.push(`<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${W - pad.right}" y2="${y.toFixed(1)}" stroke="#e3dac8" stroke-width="1"/>`);
      parts.push(`<text x="${pad.left - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#555652" font-size="11" font-family="monospace">${lbl}</text>`);
    }

    // Bars first (behind baseline & MED line)
    for (let i = 0; i < AGE_BINS.length; i++) {
      const y = yOf(gVals[i]);
      const bh = Math.max(0, pad.top + ch - y);
      const bx = xC(i) - barW / 2;
      const gPct = ((gBins[i] / gN) * 100).toFixed(1);
      const bPct = ((bBins[i] / bN) * 100).toFixed(1);
      const barAria = `Age ${AGE_BINS[i].label}: ${fmtNum(gBins[i])} cases (${gPct}%), county baseline ${bPct}%`;
      parts.push(`<rect class="cw-age-bar" tabindex="0" role="img" aria-label="${esc(barAria)}" x="${bx.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${bh.toFixed(1)}" fill="#c87b64" stroke="#222326" stroke-width="1" data-bin="${i}" data-cnt="${gBins[i]}" data-gpct="${gPct}" data-bpct="${bPct}" style="cursor:crosshair;"/>`);
      parts.push(`<text x="${xC(i).toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="#43464b" font-size="11" font-family="sans-serif">${AGE_BINS[i].label}</text>`);
    }

    // Dashed county baseline & MED line drawn behind value labels
    const pts = bVals.map((v, i) => `${xC(i).toFixed(1)},${yOf(v).toFixed(1)}`).join(" ");
    parts.push(`<polyline fill="none" stroke="#486071" stroke-width="2" stroke-dasharray="5,3" points="${pts}" pointer-events="none"/>`);

    if (st.median != null) {
      const mx = pad.left + Math.min(9.9, Math.max(0, st.median / 10)) * stepW;
      const pillX = Math.min(W - pad.right - 66, Math.max(pad.left + 2, mx - 33));
      parts.push(`<line x1="${mx.toFixed(1)}" y1="20" x2="${mx.toFixed(1)}" y2="${pad.top + ch}" stroke="#222326" stroke-width="1" stroke-dasharray="2,2" pointer-events="none"/>`);
      const medText = `${st.n === 1 ? "AGE" : "MED"} ${st.median.toFixed(0)}`;
      parts.push(`<rect x="${pillX.toFixed(1)}" y="3" width="66" height="17" rx="8.5" fill="#e4c786" stroke="#222326" stroke-width="0.9" pointer-events="none"/>`);
      parts.push(`<text x="${(pillX + 33).toFixed(1)}" y="15" text-anchor="middle" fill="#222326" font-size="11" font-family="monospace" font-weight="700">${medText}</text>`);
    }

    // Value labels drawn LAST with paper-colored halo so MED & baseline never cut through text
    for (let i = 0; i < AGE_BINS.length; i++) {
      if (gBins[i] <= 0) continue;
      const y = yOf(gVals[i]);
      const bh = Math.max(0, pad.top + ch - y);
      if (bh <= 14) continue;
      const gPct = ((gBins[i] / gN) * 100).toFixed(1);
      parts.push(`<text x="${xC(i).toFixed(1)}" y="${(y - 7).toFixed(1)}" text-anchor="middle" fill="#222326" stroke="#f7f2e7" stroke-width="10" stroke-linejoin="round" style="paint-order:stroke fill;" font-size="11" font-family="monospace" pointer-events="none">${isPct ? gPct + "%" : fmtNum(gBins[i])}</text>`);
    }

    parts.push(`<line x1="${pad.left}" y1="${pad.top + ch}" x2="${W - pad.right}" y2="${pad.top + ch}" stroke="#222326" stroke-width="1.2"/>`);
    parts.push(`</svg>`);
    els.ageChart.innerHTML = parts.join("");

    els.ageChart.querySelectorAll(".cw-age-bar").forEach((rect) => {
      const tipHtml = () => {
        const i = Number(rect.dataset.bin);
        const delta = (Number(rect.dataset.gpct) - Number(rect.dataset.bpct)).toFixed(1);
        return `<div class="tt-head">Age ${AGE_BINS[i].label}</div>` +
          `<div class="tt-row"><span>${esc(shortLabel(g.label))}</span><strong>${fmtNum(rect.dataset.cnt)} (${rect.dataset.gpct}%)</strong></div>` +
          `<div class="tt-row"><span>County</span><strong>${rect.dataset.bpct}%</strong></div>` +
          `<div class="tt-row"><span>Delta</span><strong>${Number(delta) >= 0 ? "+" : ""}${delta} pp</strong></div>`;
      };
      rect.addEventListener("mouseenter", (evt) => { rect.setAttribute("fill", "#d5b164"); showTooltip(evt, tipHtml()); });
      rect.addEventListener("mousemove", moveTooltip);
      rect.addEventListener("mouseleave", () => { rect.setAttribute("fill", "#c87b64"); hideTooltip(); });
      rect.addEventListener("focus", () => { rect.setAttribute("fill", "#d5b164"); showTooltipAtEl(rect, tipHtml()); });
      rect.addEventListener("blur", () => { rect.setAttribute("fill", "#c87b64"); hideTooltip(); });
    });
  }

  function renderSpectrumChart(activeGroup) {
    if (state.specMode === "rare") {
      renderRareTailInSpectrum(activeGroup);
      return;
    }
    if (els.spectrumCaption) {
      els.spectrumCaption.textContent = `Where this place sits across all ${fmtNum(state.groups.length)} ${state.groups.length === 1 ? "place" : "places"} — select any dot to visit it`;
    }
    const W = 680, H = 222;
    const pad = { top: 14, right: 18, bottom: 44, left: 60 };
    const cw = W - pad.left - pad.right;
    const ch = H - pad.top - pad.bottom;

    let pts = state.groups;
    if (pts.length > 260) {
      const top = pts.slice(0, 110);
      const rest = pts.slice(110);
      const step = Math.max(1, Math.floor(rest.length / 140));
      pts = top.concat(rest.filter((_, i) => i % step === 0));
      if (!pts.some((g) => g.key === activeGroup.key)) pts.push(activeGroup);
    }

    const maxCnt = Math.max(2, state.groups[0] ? state.groups[0].count : 2);
    const maxLogY = Math.log10(maxCnt);
    const yOf = (c) => pad.top + ch - (Math.log10(Math.max(1, c)) / Math.max(0.1, maxLogY)) * ch;
    const isZipf = state.specMode === "zipf";
    const maxRank = Math.max(2, state.groups.length);
    const xOf = (g) => isZipf
      ? pad.left + (Math.log10(g.rank) / Math.log10(maxRank)) * cw
      : pad.left + (Math.min(100, Math.max(0, ensureAgeStats(g).median ?? 50)) / 100) * cw;

    const specDesc = isZipf ? "Rank-frequency curve (log scale)" : "Median age versus log death count across locations";
    const parts = [
      `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${specDesc}. Select any dot to inspect that location.">`,
      `<title>${specDesc}</title>`,
    ];
    [1, 10, 100, 1000, 10000, 50000, 100000].forEach((v) => {
      if (v > maxCnt * 1.1) return;
      const y = yOf(v);
      parts.push(`<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${W - pad.right}" y2="${y.toFixed(1)}" stroke="#e3dac8" stroke-width="0.9"/>`);
      parts.push(`<text x="${pad.left - 7}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#555652" font-size="11" font-family="monospace">${v >= 1000 ? v / 1000 + "k" : v}</text>`);
    });

    if (isZipf) {
      [1, 2, 5, 10, 25, 50, 100, 500, 1000, 2000].forEach((rk) => {
        if (rk > maxRank) return;
        const x = pad.left + (Math.log10(rk) / Math.log10(maxRank)) * cw;
        parts.push(`<text x="${x.toFixed(1)}" y="${H - 22}" text-anchor="middle" fill="#555652" font-size="11" font-family="monospace">#${rk}</text>`);
      });
      const step = Math.max(1, Math.floor(state.groups.length / 180));
      const lp = state.groups.filter((_, i) => i % step === 0 || i === state.groups.length - 1).map((g) => `${xOf(g).toFixed(1)},${yOf(g.count).toFixed(1)}`).join(" ");
      parts.push(`<polyline fill="none" stroke="#486071" stroke-width="1.2" points="${lp}" pointer-events="none"/>`);
    } else {
      for (let a = 0; a <= 100; a += 20) {
        const x = pad.left + (a / 100) * cw;
        parts.push(`<text x="${x.toFixed(1)}" y="${H - 22}" text-anchor="middle" fill="#555652" font-size="11" font-family="monospace">${a}y</text>`);
      }
      if (state.baseline.ageStats.median != null) {
        const bx = pad.left + (state.baseline.ageStats.median / 100) * cw;
        parts.push(`<line x1="${bx.toFixed(1)}" y1="${pad.top}" x2="${bx.toFixed(1)}" y2="${pad.top + ch}" stroke="#486071" stroke-dasharray="3,3" stroke-width="1"/>`);
      }
    }

    const draw = pts.filter((g) => g.key !== activeGroup.key);
    draw.push(activeGroup);

    for (const g of draw) {
      const st = ensureAgeStats(g);
      if (!isZipf && st.median == null) continue;
      let hash = 0;
      for (let i = 0; i < g.key.length; i++) hash = (hash * 31 + g.key.charCodeAt(i)) & 0xff;
      const jit = g.count <= 2 && !isZipf ? ((hash % 9) - 4) * 1.1 : 0;
      const x = xOf(g), y = yOf(g.count) + jit;
      const isAct = g.key === activeGroup.key;
      const fill = isAct ? "#e4c786" : (g.count <= 15 ? "#c87b64" : "#7e96a8");
      const r = isAct ? 6 : g.count > 100 ? 4.6 : 3.5;

      if (isAct) {
        parts.push(`<line x1="${(x - 11).toFixed(1)}" y1="${y.toFixed(1)}" x2="${(x + 11).toFixed(1)}" y2="${y.toFixed(1)}" stroke="#222326" stroke-width="0.9" pointer-events="none"/>`);
        parts.push(`<line x1="${x.toFixed(1)}" y1="${(y - 11).toFixed(1)}" x2="${x.toFixed(1)}" y2="${(y + 11).toFixed(1)}" stroke="#222326" stroke-width="0.9" pointer-events="none"/>`);
      }
      const aria = `${shortLabel(g.label)}: ${fmtNum(g.count)} cases, rank ${g.rank}, median age ${st.median != null ? Math.round(st.median) : "unknown"}`;
      parts.push(`<circle class="cw-spec-dot" tabindex="0" role="button" aria-label="${esc(aria)}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}" fill="${fill}" stroke="#222326" stroke-width="${isAct ? "1.4" : "0.85"}" data-key="${esc(g.key)}" style="cursor:pointer;"/>`);
    }

    parts.push(`<line x1="${pad.left}" y1="${pad.top + ch}" x2="${W - pad.right}" y2="${pad.top + ch}" stroke="#222326" stroke-width="1.2"/>`);
    parts.push(`<text x="${(pad.left + cw / 2).toFixed(1)}" y="${H - 5}" text-anchor="middle" fill="#555652" font-size="11" font-family="sans-serif">${isZipf ? "Rank (log scale)" : "Typical age (yrs)"}</text>`);
    parts.push(`<text x="15" y="${(pad.top + ch / 2).toFixed(1)}" text-anchor="middle" fill="#555652" font-size="11" font-family="sans-serif" transform="rotate(-90 15 ${(pad.top + ch / 2).toFixed(1)})">Deaths (log)</text>`);
    parts.push(`</svg>`);
    const legendHtml = `<div class="scatter-legend" aria-hidden="true">` +
      `<span><i style="background:#7e96a8;"></i>Common (&gt;15)</span>` +
      `<span><i style="background:#c87b64;"></i>Rare (&le;15)</span>` +
      `<span><i style="background:#e4c786;"></i>Selected</span>` +
      (!isZipf ? `<span><i style="border-radius:0;height:0;border-top:1.5px dashed #486071;border-right:0;border-bottom:0;border-left:0;width:12px;"></i>County median</span>` : ``) +
      `</div>`;
    els.spectrumChart.innerHTML = parts.join("") + legendHtml;
    wireScatterDots(els.spectrumChart, ".cw-spec-dot");
  }

  function renderTimePanel(g, mCounts, yCounts) {
    const isYear = state.timeMode === "year";
    const endY = archiveEndYear();
    els.timePanelCaption.textContent = isYear ? `Yearly trend (2000–${endY})` : "Deaths by month";
    els.calendarGrid.hidden = isYear;
    if (els.calendarKey) els.calendarKey.hidden = isYear;
    els.yearChart.hidden = !isYear;

    if (!isYear) {
      const maxV = Math.max(...mCounts);
      const minV = Math.min(...mCounts);
      const span = maxV - minV;
      const total = mCounts.reduce((a, b2) => a + b2, 0);
      const peakMonths = [];
      if (maxV > 0) {
        for (let m = 0; m < 12; m++) {
          if (mCounts[m] === maxV) peakMonths.push(m);
        }
      }
      const eraBit = state.cohort === "all" ? "" : ` · ${eraLabel()}`;
      let peakStr = "—";
      if (total && peakMonths.length) {
        if (peakMonths.length === 1) {
          peakStr = `Peak: ${MONTH_FULL[peakMonths[0]]} (${fmtNum(maxV)})`;
        } else if (peakMonths.length === 2) {
          peakStr = `Peak: ${MONTH_FULL[peakMonths[0]]} & ${MONTH_FULL[peakMonths[1]]} tied (${fmtNum(maxV)})`;
        } else {
          peakStr = `Peak: ${peakMonths.length} months tied (${fmtNum(maxV)})`;
        }
        if (total >= 24 && minV > 0) {
          peakStr += ` · ${(maxV / minV).toFixed(1)}× lowest month`;
        } else if (total < 24) {
          peakStr += ` · small sample (n=${fmtNum(total)})`;
        }
        peakStr += eraBit;
      }
      els.timePeakMeta.textContent = peakStr;

      const palette = total < 24
        ? ["#f7f2e7", "#f2e7e0", "#ebd3c9", "#dfb7a8", "#c87b64"]
        : ["#f7f2e7", "#f0dfd7", "#e3b8aa", "#c87b64", "#a65b45"];
      els.calendarGrid.innerHTML = mCounts.map((c, m) => {
        let lvl = 0;
        if (c > 0) {
          lvl = span > 0 ? Math.min(4, Math.floor(((c - minV) / span) * 4.999)) : 2;
        }
        const isPeak = maxV > 0 && c === maxV;
        const pct = total ? ((c / total) * 100).toFixed(1) : "0.0";
        const peakAria = isPeak ? (peakMonths.length > 1 ? ", tied peak month" : ", peak month") : "";
        return `<div class="cal-month${isPeak ? " is-peak" : ""}" tabindex="0" role="img" aria-label="${MONTH_FULL[m]}: ${fmtNum(c)} cases (${pct}%)${peakAria}" data-m="${m}" data-cnt="${c}" data-pct="${pct}"><div class="cal-month-name">${MONTHS[m]}</div><div class="cal-heat-cell" aria-hidden="true" style="background:${palette[lvl]};"></div><div class="cal-count">${fmtNum(c)}</div></div>`;
      }).join("");

      els.calendarGrid.querySelectorAll(".cal-month").forEach((el) => {
        const tipHtml = () => `<div class="tt-head">${MONTH_FULL[Number(el.dataset.m)]}</div><div class="tt-row"><span>Cases</span><strong>${fmtNum(el.dataset.cnt)} (${el.dataset.pct}%)</strong></div>`;
        el.addEventListener("mouseenter", (evt) => showTooltip(evt, tipHtml()));
        el.addEventListener("mousemove", moveTooltip);
        el.addEventListener("mouseleave", hideTooltip);
        el.addEventListener("focus", () => showTooltipAtEl(el, tipHtml()));
        el.addEventListener("blur", hideTooltip);
      });
    } else {
      // Yearly sparkbars (2000–present); note pre-2000 sparsity transparently
      const yrs = [];
      for (let y = 2000; y <= endY; y++) yrs.push(y);
      const vals = yrs.map((y) => yCounts.get(y) || 0);
      const shownTotal = vals.reduce((a, b2) => a + b2, 0);
      const pre2000 = Math.max(0, g.count - shownTotal);
      const maxV = Math.max(1, ...vals);
      const peakY = yrs[vals.indexOf(Math.max(...vals))];
      const preNote = pre2000 > 0 ? ` · ${fmtNum(pre2000)} pre-2000 not shown (sparser archive)` : "";
      els.timePeakMeta.textContent = Math.max(...vals) > 0 ? `Peak year: ${peakY} (${fmtNum(Math.max(...vals))})${preNote}` : (pre2000 > 0 ? `All ${fmtNum(pre2000)} cases pre-2000` : "—");

      const W = 360, H = 180;
      const pad = { top: 12, right: 22, bottom: 28, left: 42 };
      const cw = W - pad.left - pad.right, ch = H - pad.top - pad.bottom;
      const stepW = cw / yrs.length;
      const barW = Math.max(4, stepW * 0.72);

      const parts = [
        `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Yearly deaths from 2000 to ${endY} for ${esc(g.label)}">`,
        `<title>Yearly deaths (2000–${endY}) for ${esc(g.label)}, peak ${peakY}</title>`,
      ];
      [0, Math.round(maxV / 2), maxV].forEach((t) => {
        const y = pad.top + ch - (t / maxV) * ch;
        parts.push(`<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${W - pad.right}" y2="${y.toFixed(1)}" stroke="#e3dac8" stroke-width="0.8"/>`);
        parts.push(`<text x="${pad.left - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#555652" font-size="11" font-family="monospace">${t >= 1000 ? (t / 1000).toFixed(1) + "k" : t}</text>`);
      });
      yrs.forEach((y, i) => {
        const v = vals[i];
        const bh = (v / maxV) * ch;
        const bx = pad.left + i * stepW + (stepW - barW) / 2;
        const by = pad.top + ch - bh;
        parts.push(`<rect class="yr-bar" tabindex="0" role="img" aria-label="${y}: ${fmtNum(v)} cases" x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0, bh).toFixed(1)}" fill="${y === peakY ? "#c87b64" : "#7e96a8"}" stroke="#222326" stroke-width="0.5" data-y="${y}" data-v="${v}" style="cursor:crosshair;"/>`);
        if (y === 2000 || y === 2010 || y === 2020 || y === endY) {
          parts.push(`<text x="${(bx + barW / 2).toFixed(1)}" y="${H - 9}" text-anchor="middle" fill="#555652" font-size="11" font-family="monospace">'${String(y).slice(2)}</text>`);
        }
      });
      parts.push(`<line x1="${pad.left}" y1="${pad.top + ch}" x2="${W - pad.right}" y2="${pad.top + ch}" stroke="#222326" stroke-width="1"/>`);
      parts.push(`</svg>`);
      els.yearChart.innerHTML = parts.join("");

      els.yearChart.querySelectorAll(".yr-bar").forEach((bar) => {
        const tipHtml = () => `<div class="tt-head">${bar.dataset.y}</div><div class="tt-row"><span>Cases</span><strong>${fmtNum(bar.dataset.v)}</strong></div>`;
        bar.addEventListener("mouseenter", (evt) => { bar.setAttribute("fill", "#d5b164"); showTooltip(evt, tipHtml()); });
        bar.addEventListener("mousemove", moveTooltip);
        bar.addEventListener("mouseleave", () => { bar.setAttribute("fill", Number(bar.dataset.y) === peakY ? "#c87b64" : "#7e96a8"); hideTooltip(); });
        bar.addEventListener("focus", () => { bar.setAttribute("fill", "#d5b164"); showTooltipAtEl(bar, tipHtml()); });
        bar.addEventListener("blur", () => { bar.setAttribute("fill", Number(bar.dataset.y) === peakY ? "#c87b64" : "#7e96a8"); hideTooltip(); });
      });
    }
  }

  function renderRareTailInSpectrum(activeGroup) {
    const rares = state.groups.filter((g) => g.count <= 15 && ensureAgeStats(g).median != null);
    if (els.spectrumCaption) {
      const inTail = activeGroup && activeGroup.count <= 15;
      els.spectrumCaption.textContent = inTail
        ? `Rare places (≤15) · ${fmtNum(rares.length)} places — select any dot to visit it`
        : `Rare places (≤15) · ${fmtNum(rares.length)} places (selected place has n=${fmtNum(activeGroup.count)})`;
    }
    if (!rares.length) {
      els.spectrumChart.innerHTML = `<div class="empty-state">No rare places (≤15) in this era.</div>`;
      return;
    }

    const W = 680, H = 238;
    const pad = { top: 20, right: 24, bottom: 44, left: 60 };
    const cw = W - pad.left - pad.right, ch = H - pad.top - pad.bottom;

    // Fit x-axis tightly to the rare sites (plus baseline median) so dots breathe!
    const meds = rares.map((g) => ensureAgeStats(g).median);
    if (state.baseline.ageStats.median != null) meds.push(state.baseline.ageStats.median);
    const minA = Math.max(0, Math.floor((Math.min(...meds) - 6) / 5) * 5);
    const maxA = Math.min(100, Math.ceil((Math.max(...meds) + 8) / 5) * 5);
    const spanA = Math.max(10, maxA - minA);
    const xOf = (a) => pad.left + ((Math.min(maxA, Math.max(minA, a)) - minA) / spanA) * cw;
    const yOf = (c) => pad.top + ch - (Math.min(16, c) / 16) * ch;

    const parts = [
      `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Zoomed scatter plot of rare locations with 15 or fewer deaths by typical age and count. Select any dot to inspect that location.">`,
      `<title>Rare places (≤15) by typical age and recorded deaths</title>`,
    ];
    [4, 8, 12, 16].forEach((yv) => {
      const y = yOf(yv);
      parts.push(`<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${W - pad.right}" y2="${y.toFixed(1)}" stroke="#e3dac8" stroke-width="0.9"/>`);
      parts.push(`<text x="${pad.left - 7}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="#555652" font-size="11" font-family="monospace">${yv}</text>`);
    });
    const tickStep = spanA <= 30 ? 5 : 10;
    for (let a = minA; a <= maxA; a += tickStep) {
      parts.push(`<text x="${xOf(a).toFixed(1)}" y="${H - 22}" text-anchor="middle" fill="#555652" font-size="11" font-family="monospace">${a}y</text>`);
    }
    if (state.baseline.ageStats.median != null) {
      const bx = xOf(state.baseline.ageStats.median);
      parts.push(`<line x1="${bx.toFixed(1)}" y1="${pad.top}" x2="${bx.toFixed(1)}" y2="${pad.top + ch}" stroke="#486071" stroke-dasharray="3,3" stroke-width="1"/>`);
    }

    const sample = rares.length > 180 ? rares.filter((_, i) => i % Math.ceil(rares.length / 170) === 0 || rares[i].key === activeGroup.key) : rares;
    const draw = sample.filter((g) => g.key !== activeGroup.key);
    if (sample.some((g) => g.key === activeGroup.key)) draw.push(activeGroup);

    // Draw dots first, compute positions for clean non-overlapping inline labels
    const placedBoxes = [];
    const labelQueue = [];

    for (const g of draw) {
      const st = ensureAgeStats(g);
      let hash = 0;
      for (let i = 0; i < g.key.length; i++) hash = (hash * 31 + g.key.charCodeAt(i)) & 0xff;
      const jit = g.count <= 4 ? ((hash % 5) - 2) * 0.8 : 0;
      const x = xOf(st.median), y = yOf(g.count) + jit;
      const isAct = g.key === activeGroup.key;
      if (isAct) {
        parts.push(`<line x1="${(x - 11).toFixed(1)}" y1="${y.toFixed(1)}" x2="${(x + 11).toFixed(1)}" y2="${y.toFixed(1)}" stroke="#222326" stroke-width="0.9" pointer-events="none"/>`);
        parts.push(`<line x1="${x.toFixed(1)}" y1="${(y - 11).toFixed(1)}" x2="${x.toFixed(1)}" y2="${(y + 11).toFixed(1)}" stroke="#222326" stroke-width="0.9" pointer-events="none"/>`);
      }
      const aria = `${shortLabel(g.label)}: ${fmtNum(g.count)} cases, rank ${g.rank}, ${st.n === 1 ? "age" : "median age"} ${Math.round(st.median)}`;
      parts.push(`<circle class="cw-rare-dot" tabindex="0" role="button" aria-label="${esc(aria)}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${isAct ? 6 : 4.2}" fill="${isAct ? "#e4c786" : (g.count <= 2 ? "#c87b64" : "#7e96a8")}" stroke="#222326" stroke-width="${isAct ? "1.4" : "0.85"}" data-key="${esc(g.key)}" style="cursor:pointer;"/>`);
      if (sample.length <= 20) {
        placedBoxes.push({ x1: x - 6, y1: y - 6, x2: x + 6, y2: y + 6 }); // keep labels off dots!
        labelQueue.push({ g, x, y, text: g.label.split(" / ")[0] });
      }
    }

    // Greedy collision-free label placement (try right, left, above, below offsets)
    const overlaps = (a, b) => !(a.x2 < b.x1 || a.x1 > b.x2 || a.y2 < b.y1 || a.y1 > b.y2);
    const labelParts = [];
    for (const item of labelQueue) {
      const estW = Math.max(28, item.text.length * 6.2);
      const h = 13;
      const candidates = [
        { lx: item.x + 8, ly: item.y + 4, anchor: "start", leader: false },
        { lx: item.x - 8, ly: item.y + 4, anchor: "end", leader: false },
        { lx: item.x, ly: item.y - 10, anchor: "middle", leader: true },
        { lx: item.x, ly: item.y + 18, anchor: "middle", leader: true },
        { lx: item.x + 12, ly: item.y - 12, anchor: "start", leader: true },
        { lx: item.x - 12, ly: item.y - 12, anchor: "end", leader: true },
        { lx: item.x + 12, ly: item.y + 20, anchor: "start", leader: true },
        { lx: item.x - 12, ly: item.y + 20, anchor: "end", leader: true },
        { lx: item.x, ly: item.y - 24, anchor: "middle", leader: true },
        { lx: item.x, ly: item.y + 32, anchor: "middle", leader: true },
      ];
      let chosen = candidates[0];
      for (const c of candidates) {
        const bx1 = c.anchor === "start" ? c.lx : c.anchor === "end" ? c.lx - estW : c.lx - estW / 2;
        const box = { x1: bx1 - 2, y1: c.ly - h + 2, x2: bx1 + estW + 2, y2: c.ly + 2 };
        if (box.x1 < pad.left - 4 || box.x2 > W - pad.right + 4 || box.y1 < 4 || box.y2 > pad.top + ch + 2) continue;
        if (!placedBoxes.some((b) => overlaps(box, b))) {
          placedBoxes.push(box);
          chosen = c;
          break;
        }
      }
      if (chosen.leader) {
        const tx = chosen.anchor === "middle" ? chosen.lx : (chosen.anchor === "start" ? chosen.lx - 2 : chosen.lx + 2);
        const ty = chosen.ly < item.y ? chosen.ly + 2 : chosen.ly - 9;
        labelParts.push(`<line x1="${item.x.toFixed(1)}" y1="${item.y.toFixed(1)}" x2="${tx.toFixed(1)}" y2="${ty.toFixed(1)}" stroke="#cfc5b0" stroke-width="0.9" pointer-events="none"/>`);
      }
      labelParts.push(`<text x="${chosen.lx.toFixed(1)}" y="${chosen.ly.toFixed(1)}" text-anchor="${chosen.anchor}" fill="#43464b" stroke="#f7f2e7" stroke-width="3.5" stroke-linejoin="round" style="paint-order:stroke fill;" font-size="11" font-family="sans-serif" pointer-events="none">${esc(item.text)}</text>`);
    }

    parts.push(labelParts.join(""));
    parts.push(`<line x1="${pad.left}" y1="${pad.top + ch}" x2="${W - pad.right}" y2="${pad.top + ch}" stroke="#222326" stroke-width="1.2"/>`);
    parts.push(`<text x="${(pad.left + cw / 2).toFixed(1)}" y="${H - 5}" text-anchor="middle" fill="#555652" font-size="11" font-family="sans-serif">Typical age (yrs)</text>`);
    parts.push(`<text x="15" y="${(pad.top + ch / 2).toFixed(1)}" text-anchor="middle" fill="#555652" font-size="11" font-family="sans-serif" transform="rotate(-90 15 ${(pad.top + ch / 2).toFixed(1)})">Recorded deaths</text>`);
    parts.push(`</svg>`);
    const legendHtml = `<div class="scatter-legend" aria-hidden="true">` +
      `<span><i style="background:#7e96a8;"></i>3&ndash;15 deaths</span>` +
      `<span><i style="background:#c87b64;"></i>1&ndash;2 deaths</span>` +
      `<span><i style="background:#e4c786;"></i>Selected</span>` +
      `<span><i style="border-radius:0;height:0;border-top:1.5px dashed #486071;border-right:0;border-bottom:0;border-left:0;width:12px;"></i>County median</span>` +
      `</div>`;
    els.spectrumChart.innerHTML = parts.join("") + legendHtml;
    wireScatterDots(els.spectrumChart, ".cw-rare-dot");
  }

  function wireScatterDots(container, sel) {
    container.querySelectorAll(sel).forEach((dot) => {
      const tipHtml = () => {
        const g = state.groupMap.get(dot.dataset.key);
        if (!g) return "";
        const st = ensureAgeStats(g);
        return `<div class="tt-head">${esc(shortLabel(g.label))}</div><div class="tt-row"><span>Cases</span><strong>${fmtNum(g.count)} (#${g.rank})</strong></div><div class="tt-row"><span>Median age</span><strong>${st.median != null ? Math.round(st.median) + "y" : "—"}</strong></div>`;
      };
      const resetR = () => {
        const g = state.groupMap.get(dot.dataset.key);
        const isAct = g && g.key === state.selectedKey;
        dot.setAttribute("r", String(isAct ? 5.5 : (sel === ".cw-rare-dot" ? 3.8 : (g && g.count > 100 ? 4.6 : 3.5))));
      };
      dot.addEventListener("mouseenter", (evt) => { dot.setAttribute("r", "6"); showTooltip(evt, tipHtml()); });
      dot.addEventListener("mousemove", moveTooltip);
      dot.addEventListener("mouseleave", () => { resetR(); hideTooltip(); });
      dot.addEventListener("focus", () => { dot.setAttribute("r", "6"); showTooltipAtEl(dot, tipHtml()); });
      dot.addEventListener("blur", () => { resetR(); hideTooltip(); });
      dot.addEventListener("click", () => { hideTooltip(); selectLocation(dot.dataset.key, true); });
      dot.addEventListener("keydown", (evt) => {
        if (evt.key === "Enter" || evt.key === " ") {
          evt.preventDefault();
          hideTooltip();
          selectLocation(dot.dataset.key, true);
        }
      });
    });
  }

  function renderRecords(g) {
    const b = state.bundle;
    const rawExactMap = new Map();
    const ri = g.rowIndices;
    for (let k = 0; k < ri.length; k++) {
      const rp = b.rawPlaces[b.r[ri[k]]];
      rawExactMap.set(rp, (rawExactMap.get(rp) || 0) + 1);
    }
    const rawUniqueCount = rawExactMap.size;

    // Case-fold wording chips for cleaner scanning while keeping verbatim strings in the table below
    const foldMap = new Map();
    for (const [rp, cnt] of rawExactMap.entries()) {
      const low = rp.toLowerCase();
      let entry = foldMap.get(low);
      if (!entry) {
        entry = { key: low, label: rp, bestCnt: cnt, total: cnt };
        foldMap.set(low, entry);
      } else {
        entry.total += cnt;
        if (cnt > entry.bestCnt) {
          entry.label = rp;
          entry.bestCnt = cnt;
        }
      }
    }
    const rawCounts = Array.from(foldMap.values()).sort((a, b2) => b2.total - a.total);
    els.rawVariantsMeta.textContent = rawUniqueCount > rawCounts.length
      ? `${fmtNum(rawCounts.length)} wording${rawCounts.length === 1 ? "" : "s"} (${fmtNum(rawUniqueCount)} with caps)`
      : `${fmtNum(rawCounts.length)} wording${rawCounts.length === 1 ? "" : "s"}`;

    const activeLow = state.rawFilter ? state.rawFilter.toLowerCase() : null;
    const activeEntry = activeLow ? foldMap.get(activeLow) : null;
    const defaultLimit = window.innerWidth <= 860 ? 12 : 24;
    const expanded = state.showAllRawChips || rawCounts.length <= defaultLimit;
    const shownCounts = expanded ? rawCounts : rawCounts.slice(0, defaultLimit);
    const chips = shownCounts.map((entry) => {
      const isAct = activeLow === entry.key;
      return `<button type="button" class="raw-chip${isAct ? " active" : ""}" aria-pressed="${isAct ? "true" : "false"}" data-raw-lower="${esc(entry.key)}" data-raw-label="${esc(entry.label)}">${esc(entry.label)} <span class="rc">${fmtNum(entry.total)}</span></button>`;
    });
    if (activeLow) {
      chips.unshift(
        `<button type="button" class="raw-chip raw-clear-btn" id="clearRawFilterBtn" aria-label="Clear wording filter">Clear filter &times;</button>`
      );
    }
    if (rawCounts.length > defaultLimit) {
      const rem = rawCounts.length - defaultLimit;
      chips.push(
        `<button type="button" class="raw-chip raw-more-btn" id="toggleAllRawChipsBtn" aria-expanded="${expanded ? "true" : "false"}">` +
        `${expanded ? "Show fewer" : `Show all ${fmtNum(rawCounts.length)} (+${fmtNum(rem)} more)`}</button>`
      );
    }
    els.rawVariantsCloud.innerHTML = chips.join("");

    const clearRawBtn = $("clearRawFilterBtn");
    if (clearRawBtn) {
      clearRawBtn.addEventListener("click", () => {
        const prevLow = state.rawFilter ? state.rawFilter.toLowerCase() : null;
        state.rawFilter = null;
        renderRecords(g);
        const target = (prevLow && els.rawVariantsCloud.querySelector(`.raw-chip[data-raw-lower="${CSS.escape(prevLow)}"]`))
          || els.rawVariantsCloud.querySelector(".raw-chip[data-raw-lower]");
        if (target) target.focus();
      });
    }
    const toggleRawBtn = $("toggleAllRawChipsBtn");
    if (toggleRawBtn) {
      toggleRawBtn.addEventListener("click", () => {
        state.showAllRawChips = !state.showAllRawChips;
        renderRecords(g);
      });
    }
    els.rawVariantsCloud.querySelectorAll(".raw-chip[data-raw-lower]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const low = btn.dataset.rawLower;
        state.rawFilter = (state.rawFilter && state.rawFilter.toLowerCase() === low) ? null : low;
        renderRecords(g);
      });
    });

    // Filter table rows by selected raw wording chip (case-insensitive) & era selector
    let tableRows = activeLow
      ? ri.filter((idx) => b.rawPlaces[b.r[idx]].toLowerCase() === activeLow)
      : ri.slice();

    if (els.recordsEraSelect) {
      els.recordsEraSelect.hidden = ri.length <= 1;
    }
    const era = ri.length <= 1 ? "newest" : (state.recordsEra || "newest");
    let eraMeta = "";
    if (era === "oldest") {
      tableRows.reverse();
    } else if (era === "2020s") {
      tableRows = tableRows.filter((idx) => yearOf(b.ym[idx]) >= 2020);
      eraMeta = ` from 2020–${String(archiveEndYear()).slice(2)}`;
    } else if (era === "2010s") {
      tableRows = tableRows.filter((idx) => { const y = yearOf(b.ym[idx]); return y >= 2010 && y <= 2019; });
      eraMeta = " from 2010–19";
    } else if (era === "2000s") {
      tableRows = tableRows.filter((idx) => { const y = yearOf(b.ym[idx]); return y >= 2000 && y <= 2009; });
      eraMeta = " from 2000–09";
    } else if (era === "pre2000") {
      tableRows = tableRows.filter((idx) => { const y = yearOf(b.ym[idx]); return y > 0 && y < 2000; });
      eraMeta = " from pre-2000";
    }

    const show = tableRows.slice(0, 50);
    if (els.recordsTableMeta) {
      let baseText;
      if (tableRows.length > 50) {
        baseText = era === "oldest"
          ? `Showing oldest 50 of ${fmtNum(tableRows.length)}`
          : `Showing ${era === "newest" ? "newest " : ""}50 of ${fmtNum(tableRows.length)}${eraMeta}`;
      } else {
        baseText = `${fmtNum(tableRows.length)} record${tableRows.length === 1 ? "" : "s"}${eraMeta}`;
      }
      els.recordsTableMeta.textContent = activeLow
        ? `${baseText} matching “${activeEntry ? activeEntry.label : state.rawFilter}”`
        : baseText;
    }

    if (!show.length) {
      els.caseTableBody.innerHTML = `<tr><td colspan="4" class="empty-state" style="text-align:left;padding:12px 10px;">No records match this filter.</td></tr>`;
      return;
    }

    els.caseTableBody.innerHTML = show.map((idx) => {
      const id = b.id[idx];
      const y = yearOf(b.ym[idx]), m = monthOf(b.ym[idx]);
      const dt = y && m ? `${y}-${String(m).padStart(2, "0")}` : "—";
      const age = b.age[idx] >= 0 ? b.age[idx] : "—";
      const rp = b.rawPlaces[b.r[idx]];
      const url = `https://me.lacounty.gov/case-detail/?caseNumber=${encodeURIComponent(id)}`;
      return `<tr><td><a class="case-link" href="${url}" target="_blank" rel="noopener">${esc(id)}</a></td><td>${dt}</td><td>${age}</td><td>${esc(rp)}</td></tr>`;
    }).join("");
  }

  /* ==========================================================================
     Sync, Tabs, CSV Export (Streams full 185k dataset in Blob chunks!)
     ========================================================================== */
  function setToggleState(btn, active) {
    if (!btn) return;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  }

  function syncUI() {
    setToggleState(els.modeCanonicalBtn, state.mode === "canonical");
    setToggleState(els.modeRawBtn, state.mode === "raw");
    if (els.railRawNotice) els.railRawNotice.hidden = state.mode !== "raw";
    document.querySelectorAll("[data-cohort]").forEach((b) => setToggleState(b, b.dataset.cohort === state.cohort));
    document.querySelectorAll("[data-tier]").forEach((b) => setToggleState(b, b.dataset.tier === state.tier));
    setToggleState(els.railAllBtn, state.tier === "all");
    setToggleState(els.railRareBtn, state.tier === "rare");
    setToggleState(els.agePctBtn, state.ageMode === "pct");
    setToggleState(els.ageCountBtn, state.ageMode === "count");
    setToggleState(els.specAgeFreqBtn, state.specMode === "age_freq");
    setToggleState(els.specZipfBtn, state.specMode === "zipf");
    setToggleState(els.specRareBtn, state.specMode === "rare");
    setToggleState(els.timeMonthBtn, state.timeMode === "month");
    setToggleState(els.timeYearBtn, state.timeMode === "year");
    document.querySelectorAll("[data-scene]").forEach((b) => setToggleState(b, b.dataset.scene === state.scenePref));
    els.sortSelect.value = state.sort;
    els.zoneFilter.value = state.zone;
    if (els.recordsEraSelect) els.recordsEraSelect.value = state.recordsEra;
    updateFilterDot();
  }

  function updateFilterDot() {
    if (!els.filtersActiveDot) return;
    const active = state.mode !== "canonical" || state.cohort !== "all" || state.zone !== "all" || state.tier !== "all" || state.sort !== "count_desc" || state.scenePref !== "auto";
    els.filtersActiveDot.hidden = !active;
  }

  function setAboutOpen(open, moveFocus) {
    state.aboutOpen = !!open;
    if (els.explorerMain) els.explorerMain.hidden = state.aboutOpen;
    if (els.aboutPage) els.aboutPage.hidden = !state.aboutOpen;
    if (els.aboutToggleBtn) {
      els.aboutToggleBtn.setAttribute("aria-expanded", state.aboutOpen ? "true" : "false");
      els.aboutToggleBtn.classList.toggle("active", state.aboutOpen);
    }
    if (state.aboutOpen) {
      trackEvent("open_about", { open: true });
      closeCsvMenu(false);
      if (els.optionsShelf && !els.optionsShelf.hidden) {
        els.optionsShelf.hidden = true;
        els.optionsToggleBtn.setAttribute("aria-expanded", "false");
      }
      if (els.sitesDrawer && els.sitesDrawer.classList.contains("open")) {
        els.sitesDrawer.classList.remove("open");
        els.mobileSitesToggle.setAttribute("aria-expanded", "false");
      }
      window.scrollTo({ top: 0, behavior: "auto" });
      if (moveFocus && els.aboutBackTopBtn) els.aboutBackTopBtn.focus();
    } else if (moveFocus && els.aboutToggleBtn) {
      els.aboutToggleBtn.focus();
    }
    try {
      const targetHash = state.aboutOpen ? "#about" : "";
      if (window.location.hash !== targetHash) {
        history.replaceState(null, "", targetHash || window.location.pathname + window.location.search);
      }
    } catch (_) { /* ignore under restricted origins */ }
  }

  function switchTab(tabName, moveFocus) {
    state.activeTab = tabName;
    trackEvent("switch_tab", { tab: tabName });
    document.querySelectorAll("[data-tab]").forEach((b) => {
      const act = b.dataset.tab === tabName;
      b.classList.toggle("active", act);
      b.setAttribute("aria-selected", act ? "true" : "false");
      b.setAttribute("tabindex", act ? "0" : "-1");
      if (act && moveFocus) b.focus();
    });
    ["overview", "rarity", "records"].forEach((t) => {
      const pane = $(`pane-${t}`);
      if (pane) pane.hidden = t !== tabName;
    });
  }

  function selectLocation(key, scrollList) {
    if (!state.groupMap.has(key)) return;
    state.selectedKey = key;
    state.showAllRawChips = false;
    state.rawFilter = null;
    const selGroup = state.groupMap.get(key);
    trackEvent("select_place", {
      place_name: state.mode === "canonical" ? selGroup.label : "(raw)",
      zone: selGroup.zone,
      rank: selGroup.rank,
      mode: state.mode,
    });
    const targetRow = els.locationList.querySelector(`.loc-row[data-key="${CSS.escape(key)}"]`);
    if (targetRow) {
      els.locationList.querySelectorAll(".loc-row").forEach((r) => {
        const isSel = r === targetRow;
        r.classList.toggle("selected", isSel);
        r.setAttribute("aria-selected", isSel ? "true" : "false");
        r.setAttribute("tabindex", isSel ? "0" : "-1");
      });
    } else {
      renderList();
    }
    renderActiveSite();
    if (scrollList) {
      const btn = targetRow || els.locationList.querySelector(`.loc-row[data-key="${CSS.escape(key)}"]`);
      if (btn) btn.scrollIntoView({ block: "nearest", behavior: "auto" });
    }
    if (window.innerWidth <= 860 && els.sitesDrawer.classList.contains("open")) {
      els.sitesDrawer.classList.remove("open");
      els.mobileSitesToggle.setAttribute("aria-expanded", "false");
    }
  }

  function jumpRandomRare() {
    let pool = state.groups.filter((g) => g.count <= 15);
    if (!pool.length) pool = state.groups;
    const other = pool.filter((g) => g.key !== state.selectedKey);
    const chosen = (other.length ? other : pool)[Math.floor(Math.random() * (other.length ? other.length : pool.length))];
    if (!chosen) return;
    trackEvent("open_rare_place", { place_name: state.mode === "canonical" ? chosen.label : "(raw)" });
    if (!state.filteredGroups.some((g) => g.key === chosen.key)) {
      state.tier = "rare"; state.zone = "all"; state.search = ""; state.sort = "count_asc";
      els.locationSearch.value = "";
      applyFilters(); syncUI();
    }
    selectLocation(chosen.key, true);
  }

  function stepSelection(delta) {
    const arr = state.filteredGroups;
    if (!arr.length) return;
    const focusInRail = els.locationList.contains(document.activeElement);
    const idx = arr.findIndex((g) => g.key === state.selectedKey);
    const nextKey = arr[idx < 0 ? 0 : (idx + delta + arr.length) % arr.length].key;
    selectLocation(nextKey, true);
    if (focusInRail) {
      const nextBtn = els.locationList.querySelector(`.loc-row[data-key="${CSS.escape(nextKey)}"]`);
      if (nextBtn) nextBtn.focus();
    }
  }

  function approxCsvSize(n) {
    const bytes = n * 265; // ~265 bytes/row observed on full 12-col CSV
    if (bytes >= 1024 * 1024) return `~${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `~${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  function getFilteredRowIndices() {
    const out = [];
    for (let k = 0; k < state.filteredGroups.length; k++) {
      const ri = state.filteredGroups[k].rowIndices;
      for (let j = 0; j < ri.length; j++) out.push(ri[j]);
    }
    return out;
  }

  function closeCsvMenu(returnFocus) {
    if (!els.csvMenu || els.csvMenu.hidden) return;
    els.csvMenu.hidden = true;
    els.exportCsvBtn.setAttribute("aria-expanded", "false");
    if (returnFocus) els.exportCsvBtn.focus();
  }

  function openCsvMenu() {
    const g = state.groupMap.get(state.selectedKey);
    const siteN = g ? g.rowIndices.length : 0;
    const filtN = state.filteredGroups.reduce((s, gr) => s + gr.count, 0);
    const fullN = state.bundle.id.length;
    if (els.exportSiteMeta) els.exportSiteMeta.textContent = g ? `${shortLabel(g.label)} · ${fmtNum(siteN)} rows · ${approxCsvSize(siteN)}` : "No place selected";
    if (els.exportSiteCsvBtn) els.exportSiteCsvBtn.disabled = !siteN;
    if (els.exportFilteredMeta) els.exportFilteredMeta.textContent = `${eraLabel()}${state.zone !== "all" ? ` · ${state.zone}` : ""}${state.tier !== "all" ? ` · ${state.tier}` : ""} · ${fmtNum(filtN)} rows · ${approxCsvSize(filtN)}`;
    if (els.exportFullMeta) els.exportFullMeta.textContent = `${fmtNum(fullN)} rows · ${approxCsvSize(fullN)}`;
    els.csvMenu.hidden = false;
    els.exportCsvBtn.setAttribute("aria-expanded", "true");
    if (els.exportSiteCsvBtn && !els.exportSiteCsvBtn.disabled) els.exportSiteCsvBtn.focus();
  }

  function exportCsv(scope) {
    closeCsvMenu(true);
    const btn = els.exportCsvBtn;
    const orig = btn.innerHTML;
    btn.textContent = "Preparing…";
    btn.disabled = true;

    setTimeout(() => {
      try {
        const b = state.bundle;
        const aat = b.aat || {};
        const escCsv = (v) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
        const parts = ["case_num,death_date,year,month,age,place_canonical,place_raw,zone,aat_id,aat_label,aat_hierarchy,case_url\n"];

        let rows;
        let slug;
        if (scope === "site") {
          const g = state.groupMap.get(state.selectedKey);
          rows = g ? g.rowIndices : [];
          slug = g ? g.label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 32) : "site";
        } else if (scope === "filtered") {
          rows = getFilteredRowIndices();
          slug = `filtered_${state.cohort}`;
        } else {
          rows = new Array(b.id.length);
          for (let i = 0; i < b.id.length; i++) rows[i] = i;
          slug = "full_archive";
        }

        let chunk = [];
        for (let k = 0; k < rows.length; k++) {
          const i = rows[k];
          const place = b.places[b.p[i]];
          const a = aat[place] || {};
          const y = yearOf(b.ym[i]), m = monthOf(b.ym[i]);
          const d = b.d ? b.d[i] : 0;
          const dstr = y && m && d ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : (y && m ? `${y}-${String(m).padStart(2, "0")}` : "");
          const cid = b.id[i];
          const caseUrl = `https://me.lacounty.gov/case-detail/?caseNumber=${encodeURIComponent(cid)}`;
          chunk.push([
            cid, dstr, y || "", m || "", b.age[i] >= 0 ? b.age[i] : "",
            place, b.rawPlaces[b.r[i]], b.zones[b.z[i]],
            a.aatId ? `aat:${a.aatId}` : "", a.aatLabel || "", (a.hierarchy || []).join(" > "), caseUrl,
          ].map(escCsv).join(","));
          if (chunk.length >= 10000) {
            parts.push(chunk.join("\n") + "\n");
            chunk = [];
          }
        }
        if (chunk.length) parts.push(chunk.join("\n") + "\n");

        const blob = new Blob(parts, { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `la_county_medical_examiner_${slug}_${rows.length}.csv`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        trackEvent("download_csv", { scope, row_count: rows.length });
        setTimeout(() => URL.revokeObjectURL(url), 4000);
      } finally {
        btn.innerHTML = orig;
        btn.disabled = false;
      }
    }, 15);
  }

  /* ==========================================================================
     Dynamic Observations ("Marginalia") — Computed live from active cohort
     ========================================================================== */
  function buildObservations() {
    const b = state.bundle;
    const rows = state.cohortRows;
    if (!b || !rows.length) {
      state.observations = [];
      state.obsIdx = 0;
      return;
    }

    const total = rows.length;
    const places = b.places;
    const zones = b.zones;
    const pCol = b.p, zCol = b.z, rCol = b.r, ageCol = b.age, ymCol = b.ym, dCol = b.d;

    const byPlaceRows = new Array(places.length);
    const byPlaceRaw = new Array(places.length);
    const byPlaceMonths = new Array(places.length);
    const endY = archiveEndYear();
    const placeYrSets = new Array(places.length); // active years in 2000..endY
    const zoneCounts = new Int32Array(zones.length);
    const globalMonths = new Int32Array(12);
    const dowCounts = new Int32Array(7);
    const yearCounts = new Map();
    let pre2000 = 0, withDate = 0, withAge = 0, missingAge = 0;
    let under1 = 0, under18 = 0, age80 = 0, age90 = 0, age100 = 0;
    let nyCount = 0, validDayCount = 0;
    let tot2000s = 0, tot2020s = 0, home2000s = 0, home2020s = 0, sw2000s = 0, sw2020s = 0;
    let minYear = 9999, maxYear = 0, oldestPlace = null;
    const uniqueRawSeen = new Set();

    for (let k = 0; k < rows.length; k++) {
      const i = rows[k];
      const pi = pCol[i];
      const plName = places[pi];
      if (!byPlaceRows[pi]) {
        byPlaceRows[pi] = [];
        byPlaceRaw[pi] = new Set();
        byPlaceMonths[pi] = new Int32Array(12);
      }
      byPlaceRows[pi].push(i);
      byPlaceRaw[pi].add(rCol[i]);
      uniqueRawSeen.add(rCol[i]);
      zoneCounts[zCol[i]]++;
      const a = ageCol[i];
      if (a >= 0) {
        withAge++;
        if (a === 0) under1++;
        if (a < 18) under18++;
        if (a >= 80) age80++;
        if (a >= 90) age90++;
        if (a >= 100) age100++;
      } else {
        missingAge++;
      }
      const ym = ymCol[i];
      if (ym > 0) {
        withDate++;
        const y = yearOf(ym);
        const m = monthOf(ym);
        const d = dCol ? dCol[i] : 0;
        if (y > 0) {
          if (y < minYear) { minYear = y; oldestPlace = plName; }
          if (y > maxYear) maxYear = y;
          if (y < 2000) pre2000++;
          yearCounts.set(y, (yearCounts.get(y) || 0) + 1);
          if (y >= 2000 && y <= endY) {
            if (!placeYrSets[pi]) placeYrSets[pi] = new Set();
            placeYrSets[pi].add(y);
          }
          if (y >= 2000 && y <= 2009) {
            tot2000s++;
            if (plName === "Residence") home2000s++;
            else if (plName === "Sidewalk & Bench") sw2000s++;
          } else if (y >= 2020) {
            tot2020s++;
            if (plName === "Residence") home2020s++;
            else if (plName === "Sidewalk & Bench") sw2020s++;
          }
        }
        if (m >= 1 && m <= 12) {
          globalMonths[m - 1]++;
          byPlaceMonths[pi][m - 1]++;
          if (y > 0 && d >= 1 && d <= 31) {
            const dt = new Date(Date.UTC(y, m - 1, d));
            if (dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
              dowCounts[dt.getUTCDay()]++;
              validDayCount++;
              if (m === 1 && d === 1) nyCount++;
            }
          }
        }
      }
    }

    const cGroups = [];
    const cMap = new Map();
    for (let pi = 0; pi < places.length; pi++) {
      const arr = byPlaceRows[pi];
      if (!arr || !arr.length) continue;
      const g = {
        name: places[pi],
        count: arr.length,
        share: (arr.length / total) * 100,
        rows: arr,
        rawCount: byPlaceRaw[pi].size,
        months: byPlaceMonths[pi],
        _st: null,
      };
      cGroups.push(g);
      cMap.set(g.name, g);
    }
    cGroups.sort((a, b2) => b2.count - a.count);

    const stOf = (g) => {
      if (!g._st) g._st = computeAgeStatsFromIndices(g.rows);
      return g._st;
    };
    const baseSt = state.baseline && state.baseline.ageStats ? state.baseline.ageStats : computeAgeStatsFromIndices(rows);
    const baseMed = baseSt && baseSt.median != null ? Math.round(baseSt.median) : null;
    const pct = (n, d = total) => {
      const v = (n / Math.max(1, d)) * 100;
      return v < 0.1 && v > 0 ? "<0.1%" : `${v.toFixed(1)}%`;
    };
    const ageDiffPhrase = (med) => {
      if (baseMed == null) return "";
      const d = Math.round(med) - baseMed;
      if (d === 0) return `matching the ${baseMed} baseline`;
      return `${Math.abs(d)} yr${Math.abs(d) === 1 ? "" : "s"} ${d > 0 ? "older" : "younger"} than the ${baseMed} baseline`;
    };
    const eraIn = state.cohort === "all" ? "" : ` during ${eraLabel()}`;
    const sharePhrase = (n, d = total) => {
      const f = n / Math.max(1, d);
      if (f >= 0.75 && f < 0.85) return "more than three out of four";
      if (f >= 0.70 && f < 0.75) return "nearly three out of four";
      if (f >= 0.63 && f < 0.70) return "about two out of three";
      if (f >= 0.52 && f < 0.63) return "more than half";
      if (f >= 0.45 && f < 0.52) return "roughly half";
      if (f >= 0.35 && f < 0.45) return "more than a third";
      if (f >= 0.29 && f < 0.35) return "about a third";
      if (f >= 0.22 && f < 0.29) return "about a quarter";
      if (f >= 0.17 && f < 0.22) return "about one in five";
      if (f >= 0.135 && f < 0.17) return "around one in seven";
      if (f >= 0.115 && f < 0.135) return "about one in eight";
      if (f >= 0.085 && f < 0.115) return "roughly one in ten";
      if (f >= 0.04 && f < 0.085) return `about ${Math.round(f * 100)} percent`;
      if (f >= 0.009 && f < 0.04) return `roughly ${Math.round(f * 100)} percent`;
      if (f >= 0.001 && f < 0.009) return `less than one percent`;
      return "a tiny fraction of one percent";
    };
    const numWord = (n) => {
      const w = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen"];
      return n >= 0 && n < w.length ? w[n] : fmtNum(n);
    };
    const ratioWord = (r) => {
      const nearest = Math.round(r);
      if (r >= 1.8 && r < 2.25) return "twice";
      if (r >= 1.35 && r < 1.65) return "half again";
      if (Math.abs(r - nearest) <= 0.2 && nearest >= 2 && nearest <= 12) return `${numWord(nearest)} times`;
      if (r > nearest + 0.15 && nearest >= 2 && nearest <= 12) return `more than ${numWord(nearest)} times`;
      if (r < nearest - 0.15 && nearest >= 3 && nearest <= 12) return `nearly ${numWord(nearest)} times`;
      return `${numWord(nearest)} times`;
    };
    const approxRatio = (r, softWord = "about") => {
      const rw = ratioWord(r);
      return /^(more than|nearly)\b/.test(rw) ? rw : `${softWord} ${rw}`;
    };
    const capFirst = (s) => s.charAt(0).toUpperCase() + s.slice(1);
    const ageVsUsual = (med) => {
      if (baseMed == null) return "";
      const d = Math.round(med) - baseMed;
      if (d === 0) return `right around the usual ${baseMed}`;
      return `${numWord(Math.abs(d))} year${Math.abs(d) === 1 ? "" : "s"} ${d > 0 ? "older" : "younger"} than the usual ${baseMed}`;
    };
    const obsCfg = window.OBSERVATIONS_CONFIG || {};
    const friendlyMap = obsCfg.friendlyNames || {};
    const templates = obsCfg.templates || {};
    const friendlyName = (name) => friendlyMap[name] || name.toLowerCase();
    const atPlace = (name) => (name === "Residence" ? "at home" : `in ${friendlyName(name)}`);
    const renderTpl = (id, vars) => {
      const entry = templates[id];
      if (!entry || entry.enabled === false || !entry.text) return null;
      return String(entry.text).replace(/\{([a-z0-9_]+)\}/gi, (m, k) => (k in vars ? String(vars[k]) : m));
    };

    const obs = [];
    const pushTpl = (id, vars, site = null) => {
      const html = renderTpl(id, vars);
      if (html) obs.push({ html, site });
    };

    // 1–4. Concentration & top places
    if (cGroups.length >= 2) {
      const top2 = cGroups[0].count + cGroups[1].count;
      pushTpl("top2_share", {
        top2_share: sharePhrase(top2),
        top1_at: atPlace(cGroups[0].name),
        top2_at: atPlace(cGroups[1].name),
        era_in: eraIn,
      }, cGroups[0].name);
      pushTpl("top1_share", {
        top1_at: atPlace(cGroups[0].name),
        top1_share: sharePhrase(cGroups[0].count),
        era_in: eraIn,
      }, cGroups[0].name);
      pushTpl("runner_up", {
        top2_cap: capFirst(friendlyName(cGroups[1].name)),
        top1_name: friendlyName(cGroups[0].name),
        top2_count: fmtNum(cGroups[1].count),
        era_in: eraIn,
      }, cGroups[1].name);
    }
    if (cGroups.length >= 3) {
      const top3 = cGroups[0].count + cGroups[1].count + cGroups[2].count;
      pushTpl("top3_share", {
        top1_name: friendlyName(cGroups[0].name),
        top2_name: friendlyName(cGroups[1].name),
        top3_name: friendlyName(cGroups[2].name),
        top3_pct: Math.round((top3 / Math.max(1, total)) * 100),
        era_in: eraIn,
      }, cGroups[2].name);
    }

    // 5–6. Rare tail & single-case places
    const rare = cGroups.filter((g) => g.count <= 15);
    if (rare.length) {
      const rareSum = rare.reduce((a, g) => a + g.count, 0);
      pushTpl("rare_tail", {
        rare_count_word: capFirst(numWord(rare.length)),
        rare_count: fmtNum(rare.length),
        rare_sum: fmtNum(rareSum),
        era_in: eraIn,
      }, rare[rare.length - 1].name);
    }
    const singles = cGroups.filter((g) => g.count === 1);
    if (singles.length === 1) {
      pushTpl("single_place_one", {
        single1_name: friendlyName(singles[0].name),
        era_in: eraIn,
      }, singles[0].name);
    } else if (singles.length > 1) {
      pushTpl("single_place_many", {
        singles_count_word: capFirst(numWord(singles.length)),
        singles_count: fmtNum(singles.length),
        single1_name: friendlyName(singles[0].name),
        single2_name: friendlyName(singles[1].name),
        era_in: eraIn,
      }, singles[0].name);
    }

    // 7–10. Age extremes & spreads (skip generic duplicate if place already has its own line)
    const bespokeAgeSites = new Set(["Street", "Freeway & Ramp", "Nursing & Hospice", "Alley", "Jail & Custody", "Rehab & Recovery", "Hospital"]);
    const sizable = cGroups.filter((g) => stOf(g).n >= 20 && stOf(g).median != null);
    if (sizable.length >= 2) {
      const youngest = [...sizable].sort((a, b2) => stOf(a).median - stOf(b2).median)[0];
      const oldest = [...sizable].sort((a, b2) => stOf(b2).median - stOf(a).median)[0];
      const ys = stOf(youngest), os = stOf(oldest);
      if (!bespokeAgeSites.has(youngest.name)) {
        pushTpl("age_youngest_common", {
          name: friendlyName(youngest.name),
          median: Math.round(ys.median),
          era_in: eraIn,
        }, youngest.name);
      }
      if (!bespokeAgeSites.has(oldest.name)) {
        pushTpl("age_oldest_common", {
          name: friendlyName(oldest.name),
          median: Math.round(os.median),
          era_in: eraIn,
        }, oldest.name);
      }
    }
    const spreadPool = cGroups.filter((g) => stOf(g).n >= 25 && stOf(g).p25 != null && stOf(g).p75 != null);
    if (spreadPool.length >= 2) {
      const iqr = (g) => stOf(g).p75 - stOf(g).p25;
      const widest = [...spreadPool].sort((a, b2) => iqr(b2) - iqr(a))[0];
      const narrow = [...spreadPool].sort((a, b2) => iqr(a) - iqr(b2))[0];
      const ws = stOf(widest), ns = stOf(narrow);
      pushTpl("age_spread_widest", {
        name_cap: capFirst(friendlyName(widest.name)),
        name: friendlyName(widest.name),
        p25: Math.round(ws.p25),
        p75: Math.round(ws.p75),
        era_in: eraIn,
      }, widest.name);
      pushTpl("age_spread_narrow", {
        name: friendlyName(narrow.name),
        p25: Math.round(ns.p25),
        p75: Math.round(ns.p75),
        era_in: eraIn,
      }, narrow.name);
    }

    // 11–17. Specific iconic LA places
    const addAgeObs = (tplId, name) => {
      const g = cMap.get(name);
      const st = g ? stOf(g) : null;
      if (g && st.median != null && st.n >= 5) {
        const m = Math.round(st.median);
        pushTpl(tplId, {
          count: fmtNum(g.count),
          median: m,
          vs_usual: ageVsUsual(m),
          era_in: eraIn,
        }, name);
      }
    };
    addAgeObs("place_street", "Street");
    addAgeObs("place_freeway", "Freeway & Ramp");
    addAgeObs("place_nursing", "Nursing & Hospice");
    addAgeObs("place_alley", "Alley");
    addAgeObs("place_jail", "Jail & Custody");
    addAgeObs("place_rehab", "Rehab & Recovery");
    addAgeObs("place_hospital", "Hospital");

    // 18–27. Pairwise LA contrasts (direction-safe across every era)
    const addPair = (aName, bName, fn) => {
      const a = cMap.get(aName), b2 = cMap.get(bName);
      if (a && b2) fn(a, b2, a.count >= b2.count ? a.name : b2.name);
    };
    addPair("Vehicle & RV", "Sidewalk & Bench", (a, b2, site) => {
      const [hi, lo] = a.count >= b2.count ? [a, b2] : [b2, a];
      pushTpl("pair_vehicle_sidewalk", {
        hi_prep: hi.name === "Sidewalk & Bench" ? "on" : "in",
        lo_prep: lo.name === "Sidewalk & Bench" ? "on" : "in",
        hi_name: friendlyName(hi.name),
        lo_name: friendlyName(lo.name),
        hi_count: fmtNum(hi.count),
        lo_count: fmtNum(lo.count),
        era_in: eraIn,
      }, site);
    });
    addPair("Motel", "Hotel & Lodging", (a, b2, site) => {
      const [hi, lo] = a.count >= b2.count ? [a, b2] : [b2, a];
      pushTpl("pair_motel_hotel", {
        hi_cap: capFirst(friendlyName(hi.name)),
        lo_name: friendlyName(lo.name),
        ratio: approxRatio(hi.count / Math.max(1, lo.count), "roughly"),
        era_in: eraIn,
      }, site);
    });
    addPair("Parking Lot", "Garage", (a, b2, site) => {
      const [hi, lo] = a.count >= b2.count ? [a, b2] : [b2, a];
      pushTpl("pair_parking_garage", {
        hi_cap: capFirst(friendlyName(hi.name)),
        lo_name: friendlyName(lo.name),
        ratio: approxRatio(hi.count / Math.max(1, lo.count), "about"),
        hi_count: fmtNum(hi.count),
        lo_count: fmtNum(lo.count),
        era_in: eraIn,
      }, site);
    });
    addPair("Shelter & SRO", "Encampment", (a, b2, site) => {
      const sa = stOf(a), sb = stOf(b2);
      const [hi, lo] = b2.count >= a.count ? [b2, a] : [a, b2];
      const lbl = (nm) => (nm === "Encampment" ? "encampments" : "shelters and single-room hotels");
      const medBit = sa.median != null && sb.median != null
        ? ` — people in encampments are typically around ${Math.round(sb.median)}, versus ${Math.round(sa.median)} in shelters`
        : "";
      pushTpl("pair_shelter_encampment", {
        hi_label_cap: capFirst(lbl(hi.name)),
        lo_label: lbl(lo.name),
        hi_count: fmtNum(hi.count),
        lo_count: fmtNum(lo.count),
        hi_share: sharePhrase(hi.count, hi.count + lo.count),
        med_bit: medBit,
        era_in: eraIn,
      }, site);
    });
    addPair("Rail & Metro", "Bus & Stop", (a, b2, site) => {
      const [hi, lo] = a.count >= b2.count ? [a, b2] : [b2, a];
      pushTpl("pair_rail_bus", {
        hi_cap: capFirst(friendlyName(hi.name)),
        lo_name: friendlyName(lo.name),
        ratio: approxRatio(hi.count / Math.max(1, lo.count), "about"),
        era_in: eraIn,
      }, site);
    });
    addPair("Mountain & Cliff", "Beach", (a, b2, site) => {
      const [hi, lo] = a.count >= b2.count ? [a, b2] : [b2, a];
      pushTpl("pair_mountain_beach", {
        hi_name: friendlyName(hi.name),
        lo_name: friendlyName(lo.name),
        hi_count: fmtNum(hi.count),
        lo_count: fmtNum(lo.count),
        era_in: eraIn,
      }, site);
    });
    addPair("Ocean", "Pier", (a, b2, site) => {
      pushTpl("pair_ocean_pier", {
        ocean_count: fmtNum(a.count),
        pier_count: fmtNum(b2.count),
        era_in: eraIn,
      }, site);
    });
    addPair("River", "Aqueduct & Lake", (a, b2, site) => {
      pushTpl("pair_river_lake", {
        river_count: fmtNum(a.count),
        lake_count: fmtNum(b2.count),
        era_in: eraIn,
      }, site);
    });
    addPair("Aircraft", "Airport", (a, b2, site) => {
      const [hi, lo] = a.count >= b2.count ? [a, b2] : [b2, a];
      pushTpl("pair_aircraft_airport", {
        hi_name: friendlyName(hi.name),
        lo_name: friendlyName(lo.name),
        hi_count: fmtNum(hi.count),
        lo_count: fmtNum(lo.count),
        era_in: eraIn,
      }, site);
    });
    addPair("Park", "Hillside", (a, b2, site) => {
      pushTpl("pair_park_hillside", {
        park_count: fmtNum(a.count),
        hillside_count: fmtNum(b2.count),
        era_in: eraIn,
      }, site);
    });

    // Additional quiet LA contrasts (direction-safe across every era)
    const addRatioPair = (tplId, aName, bName, softWord = "about") => {
      addPair(aName, bName, (a, b2, site) => {
        const [hi, lo] = a.count >= b2.count ? [a, b2] : [b2, a];
        pushTpl(tplId, {
          hi_cap: capFirst(friendlyName(hi.name)),
          hi_name: friendlyName(hi.name),
          lo_name: friendlyName(lo.name),
          hi_count: fmtNum(hi.count),
          lo_count: fmtNum(lo.count),
          ratio: approxRatio(hi.count / Math.max(1, lo.count), softWord),
          era_in: eraIn,
        }, site);
      });
    };
    addRatioPair("pair_pool_ocean", "Pool & Hot Tub", "Ocean");
    addRatioPair("pair_yard_hallway", "Yard & Patio", "Hallway & Stairs");
    addRatioPair("pair_driveway_garage", "Driveway", "Garage");
    addRatioPair("pair_bar_gas", "Bar & Restaurant", "Gas Station");
    addRatioPair("pair_library_worship", "Library", "Place of Worship");
    addRatioPair("pair_vacant_construction", "Vacant Lot", "Construction Site");
    addRatioPair("pair_harbor_ship", "Harbor & Dock", "Ship & Boat");
    addRatioPair("pair_morgue_cemetery", "Morgue & Funeral", "Cemetery");
    addRatioPair("pair_basement_attic", "Basement", "Attic");
    addRatioPair("pair_flood_canyon", "Flood Channel", "Canyon");
    addRatioPair("pair_store_industrial", "Store & Office", "Industrial Site");
    addRatioPair("pair_shooting_golf", "Shooting Range", "Golf Course");
    addRatioPair("pair_ambulance_icu", "Ambulance", "ICU");

    // Age milestone observations
    if (under1 > 0) pushTpl("age_under_1", { count: fmtNum(under1), era_in: eraIn });
    if (under18 > 0) pushTpl("age_under_18", { count: fmtNum(under18), era_in: eraIn });
    if (age80 > 0) pushTpl("age_80_plus", { count: fmtNum(age80), era_in: eraIn });
    if (age90 > 0) pushTpl("age_90_plus", { count: fmtNum(age90), era_in: eraIn });
    if (age100 > 0) pushTpl("age_100_plus", { count: fmtNum(age100), era_in: eraIn });

    // Clusters
    const outdoorNames = ["Street", "Sidewalk & Bench", "Freeway & Ramp", "Alley", "Vehicle & RV"];
    const outdoorSum = outdoorNames.reduce((acc, nm) => acc + (cMap.get(nm)?.count || 0), 0);
    if (outdoorSum > 0) {
      pushTpl("cluster_outdoor", {
        count: fmtNum(outdoorSum),
        share: sharePhrase(outdoorSum),
        era_in: eraIn,
      }, "Street");
    }

    const wwIdx = zones.indexOf("Water & Wild");
    if (wwIdx >= 0 && zoneCounts[wwIdx] > 0) {
      pushTpl("cluster_water_wild", {
        count: fmtNum(zoneCounts[wwIdx]),
        share: sharePhrase(zoneCounts[wwIdx]),
        era_in: eraIn,
      }, "River");
    }

    const funIdx = zones.indexOf("Funerary & Forensic");
    if (funIdx >= 0 && zoneCounts[funIdx] > 0) {
      pushTpl("cluster_funerary", {
        count: fmtNum(zoneCounts[funIdx]),
        era_in: eraIn,
      }, "Cemetery");
    }

    // 2000s vs 2020s structural shifts (All-years view only)
    if (state.cohort === "all" && tot2000s >= 1000 && tot2020s >= 1000) {
      pushTpl("era_shift_home_hospital", {
        home_2000s: Math.round((home2000s / tot2000s) * 100),
        home_2020s: Math.round((home2020s / tot2020s) * 100),
      }, "Residence");
      if (sw2000s > 0 && sw2020s > 0) {
        pushTpl("era_shift_sidewalk", {
          count_2000s: fmtNum(sw2000s),
          count_2020s: fmtNum(sw2020s),
        }, "Sidewalk & Bench");
      }
    }

    // Calendar, days & seasons
    const monthSum = globalMonths.reduce((a, v) => a + v, 0);
    if (monthSum >= 12) {
      let peakM = 0, lowM = 0;
      for (let m = 1; m < 12; m++) {
        if (globalMonths[m] > globalMonths[peakM]) peakM = m;
        if (globalMonths[m] < globalMonths[lowM]) lowM = m;
      }
      pushTpl("month_peak", { month: MONTH_FULL[peakM], era_in: eraIn });
      pushTpl("month_low", { month: MONTH_FULL[lowM], era_in: eraIn });
      const jun = globalMonths[5], dec = globalMonths[11];
      if (jun > 0 && dec > 0) {
        const hi = dec >= jun ? ["December", dec, "June", jun, "Winter"] : ["June", jun, "December", dec, "Summer"];
        pushTpl("season_contrast", {
          season: hi[4],
          hi_month: hi[0],
          hi_count: fmtNum(hi[1]),
          lo_month: hi[2],
          lo_count: fmtNum(hi[3]),
          era_in: eraIn,
        });
      }
    }

    // Day-of-week & holiday calendar patterns
    if (validDayCount >= 365) {
      const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
      let peakD = 0, lowD = 0;
      for (let d = 1; d < 7; d++) {
        if (dowCounts[d] > dowCounts[peakD]) peakD = d;
        if (dowCounts[d] < dowCounts[lowD]) lowD = d;
      }
      pushTpl("dow_peak_low", {
        peak_day: DAY_NAMES[peakD],
        peak_count: fmtNum(dowCounts[peakD]),
        low_day: DAY_NAMES[lowD],
        low_count: fmtNum(dowCounts[lowD]),
        era_in: eraIn,
      });
    }
    if (state.cohort === "all" && validDayCount >= 1000 && nyCount > 0) {
      pushTpl("holiday_new_years", {
        ny_count: fmtNum(nyCount),
        avg_daily: fmtNum(Math.round(validDayCount / 365.25)),
      });
    }
    if (yearCounts.size >= 2) {
      let peakY = 0, peakYC = 0;
      for (const [yr, cnt] of yearCounts.entries()) {
        if (cnt > peakYC) { peakY = yr; peakYC = cnt; }
      }
      if (peakY > 0) {
        pushTpl("year_peak", {
          peak_year: peakY,
          peak_count: fmtNum(peakYC),
          era_in: eraIn,
        });
      }
    }

    // Strongest seasonal swing
    let bestSkew = null;
    for (const g of cGroups) {
      if (g.count < 100) continue;
      let mx = 0, mn = 1e9, mxM = 0;
      for (let m = 0; m < 12; m++) {
        const v = g.months[m];
        if (v > mx) { mx = v; mxM = m; }
        if (v < mn) mn = v;
      }
      if (mn > 0) {
        const ratio = mx / mn;
        if (!bestSkew || ratio > bestSkew.ratio) bestSkew = { g, ratio, mxM, mx, mn };
      }
    }
    if (bestSkew) {
      pushTpl("season_biggest_swing", {
        name: esc(bestSkew.g.name),
        peak_month: MONTH_FULL[bestSkew.mxM],
        ratio: ratioWord(bestSkew.ratio),
        era_in: eraIn,
      }, bestSkew.g.name);
    }

    // Life middle, completeness, continuity & typed phrasing behind the names
    if (baseMed != null && baseSt.p25 != null && baseSt.p75 != null) {
      pushTpl("archive_age_middle", {
        median: baseMed,
        p25: Math.round(baseSt.p25),
        p75: Math.round(baseSt.p75),
        era_in: eraIn,
      });
    }
    if (total > 0) {
      const ageFrac = withAge / total;
      const lead = ageFrac >= 0.97 ? "Nearly every file" : `About ${Math.round(ageFrac * 100)} percent of files`;
      pushTpl("archive_age_coverage", {
        lead,
        with_age: fmtNum(withAge),
        total: fmtNum(total),
        era_in: eraIn,
      });
    }
    if (missingAge > 0) {
      pushTpl("archive_missing_age", {
        missing_age: fmtNum(missingAge),
        total: fmtNum(total),
        era_in: eraIn,
      });
    }
    if (minYear < 9999 && maxYear > minYear) {
      pushTpl("archive_year_span", {
        min_year: minYear,
        max_year: maxYear,
        years: maxYear - minYear + 1,
        era_in: eraIn,
      });
    }
    if (state.cohort === "all" && minYear < 9999 && oldestPlace) {
      pushTpl("archive_oldest_record", {
        min_year: minYear,
        oldest_place: friendlyName(oldestPlace),
      }, oldestPlace);
    }
    if (state.cohort === "all") {
      const targetYears = endY - 2000 + 1;
      let everyYrCount = 0;
      for (let pi = 0; pi < places.length; pi++) {
        if (placeYrSets[pi] && placeYrSets[pi].size >= targetYears) everyYrCount++;
      }
      if (everyYrCount > 0) {
        pushTpl("archive_every_year", {
          count_word: capFirst(numWord(everyYrCount)),
          max_year: endY,
        });
      }
    }
    if (state.cohort === "all" && withDate > 0 && pre2000 > 0) {
      pushTpl("archive_pre2000", { era_in: eraIn });
    }
    if (cGroups.length) {
      const mostRaw = [...cGroups].sort((a, b2) => b2.rawCount - a.rawCount)[0];
      pushTpl("archive_most_variants", {
        name: esc(mostRaw.name),
        raw_count: fmtNum(mostRaw.rawCount),
        era_in: eraIn,
      }, mostRaw.name);
    }
    if (uniqueRawSeen.size > cGroups.length) {
      pushTpl("archive_raw_total", {
        place_count: cGroups.length,
        raw_count: fmtNum(uniqueRawSeen.size),
        era_in: eraIn,
      }, "__about__");
    }

    // 40. Optional hand-written notes from observations.js (`custom: [...]`)
    const customVars = {
      total: fmtNum(total),
      base_med: baseMed != null ? String(baseMed) : "",
      place_count: fmtNum(cGroups.length),
      raw_count: fmtNum(uniqueRawSeen.size),
      era_in: eraIn,
    };
    const customList = Array.isArray(obsCfg.custom) ? obsCfg.custom : [];
    for (const item of customList) {
      if (!item || item.enabled === false || !item.text) continue;
      if (Array.isArray(item.eras) && item.eras.length && !item.eras.includes(state.cohort)) continue;
      const html = String(item.text).replace(/\{([a-z0-9_]+)\}/gi, (m, k) => (k in customVars ? customVars[k] : m));
      obs.push({ html, site: item.link || null });
    }

    // Gentle Fisher–Yates shuffle so every visit feels quietly fresh (keep index 0 varied)
    for (let i = obs.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = obs[i]; obs[i] = obs[j]; obs[j] = tmp;
    }

    state.observations = obs;
    state.obsIdx = 0;
  }

  function renderObservation(animate = true) {
    if (!els.obsStrip || !els.obsText || !els.obsIndex) return;
    const list = state.observations;
    if (!list.length) {
      els.obsStrip.hidden = true;
      return;
    }
    els.obsStrip.hidden = false;
    const idx = ((state.obsIdx % list.length) + list.length) % list.length;
    state.obsIdx = idx;
    const item = list[idx];

    const apply = () => {
      els.obsIndex.textContent = `${String(idx + 1).padStart(2, "0")} / ${String(list.length).padStart(2, "0")}`;
      els.obsText.innerHTML = item.html;
      if (els.obsJumpBtn) {
        if (item.site === "__about__") {
          els.obsJumpBtn.hidden = false;
          els.obsJumpBtn.dataset.site = "__about__";
          els.obsJumpBtn.textContent = "About →";
          els.obsJumpBtn.setAttribute("aria-label", "Open About page");
        } else if (item.site) {
          els.obsJumpBtn.hidden = false;
          els.obsJumpBtn.dataset.site = item.site;
          els.obsJumpBtn.textContent = `${item.site} →`;
          els.obsJumpBtn.setAttribute("aria-label", `Jump to ${item.site}`);
        } else {
          els.obsJumpBtn.hidden = true;
          delete els.obsJumpBtn.dataset.site;
        }
      }
      els.obsText.classList.remove("is-fading");
    };

    clearTimeout(state.obsFadeTimer);
    if (animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      els.obsText.classList.add("is-fading");
      state.obsFadeTimer = setTimeout(apply, 220);
    } else {
      apply();
    }
  }

  function stepObservation(delta) {
    if (!state.observations.length) return;
    state.obsIdx = (state.obsIdx + delta + state.observations.length) % state.observations.length;
    renderObservation(false);
    restartObsTimer();
  }

  function updateObsPauseBtn() {
    if (!els.obsPauseBtn) return;
    els.obsPauseBtn.setAttribute("aria-pressed", state.obsPaused ? "true" : "false");
    els.obsPauseBtn.setAttribute("aria-label", state.obsPaused ? "Resume rotating observations" : "Pause rotating observations");
    els.obsPauseBtn.setAttribute("title", state.obsPaused ? "Resume rotation" : "Pause rotation");
    els.obsPauseBtn.innerHTML = state.obsPaused
      ? `<svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true"><polygon points="2.8,1.8 8.2,5 2.8,8.2" stroke="currentColor" stroke-width="1.15" stroke-linejoin="round"/></svg>`
      : `<svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true"><line x1="3.2" y1="1.8" x2="3.2" y2="8.2" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/><line x1="6.8" y1="1.8" x2="6.8" y2="8.2" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>`;
  }

  function restartObsTimer() {
    clearInterval(state.obsTimer);
    state.obsTimer = null;
    if (state.obsPaused || state.observations.length < 2) return;
    const ms = Math.max(2500, Number((window.OBSERVATIONS_CONFIG && window.OBSERVATIONS_CONFIG.intervalMs) || 8500));
    state.obsTimer = setInterval(() => {
      if (state.obsPaused || state.obsHoverPaused || state.aboutOpen || state.tourOpen || document.hidden) return;
      state.obsIdx = (state.obsIdx + 1) % state.observations.length;
      renderObservation(true);
    }, ms);
  }

  function renderAll(scrollList) {
    renderHeader();
    renderList();
    renderActiveSite();
    if (scrollList && state.selectedKey) {
      const btn = els.locationList.querySelector(`.loc-row[data-key="${CSS.escape(state.selectedKey)}"]`);
      if (btn) btn.scrollIntoView({ block: "nearest" });
    }
  }

  async function loadBundle() {
    if (window.__CORONER_DATA_GZ__) {
      const binStr = atob(window.__CORONER_DATA_GZ__);
      const bytes = new Uint8Array(binStr.length);
      for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
      const ds = new DecompressionStream("gzip");
      const stream = new Blob([bytes]).stream().pipeThrough(ds);
      const text = await new Response(stream).text();
      return JSON.parse(text);
    }
    if (window.__CORONER_DATA__) return window.__CORONER_DATA__;
    // Try gzipped modular fetch first, fall back to plain JSON
    try {
      const gzRes = await fetch("./data/cases_bundle.json.gz");
      if (gzRes.ok && typeof DecompressionStream !== "undefined") {
        const stream = gzRes.body.pipeThrough(new DecompressionStream("gzip"));
        return JSON.parse(await new Response(stream).text());
      }
    } catch (_) { /* fall back to plain JSON */ }
    const res = await fetch("./data/cases_bundle.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }

  function normalizeLegacyBundleIfNeeded(bundle) {
    if (bundle.format === "columnar-v2") return bundle;
    // Upgrade legacy row-array bundle into columnar-v2 shape automatically
    const rows = bundle.rows || [];
    const id = [], age = [], ym = [], p = [], z = [], r = [], e = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      id.push(row[0]); age.push(row[1]);
      ym.push(row[2] >= 1900 ? ((row[2] - 1900) << 4) | row[3] : 0);
      p.push(row[4]); z.push(row[5]); r.push(row[6]);
      if (row[8] >= 0) e.push([i, row[8]]);
    }
    return { ...bundle, format: "columnar-v2", id, age, ym, p, z, r, e };
  }

  function bindEvents() {
    if (els.homeBrandBtn) {
      els.homeBrandBtn.addEventListener("click", () => {
        closeCsvMenu(false);
        if (state.aboutOpen) setAboutOpen(false, false);
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    }

    if (els.aboutToggleBtn) {
      els.aboutToggleBtn.addEventListener("click", () => setAboutOpen(!state.aboutOpen, !state.aboutOpen));
    }
    if (els.aboutBackTopBtn) {
      els.aboutBackTopBtn.addEventListener("click", () => setAboutOpen(false, true));
    }
    if (els.aboutBackFootBtn) {
      els.aboutBackFootBtn.addEventListener("click", () => setAboutOpen(false, true));
    }
    if (els.footerPrivacyBtn) {
      els.footerPrivacyBtn.addEventListener("click", () => {
        setAboutOpen(true, false);
        const sec = $("aboutPrivacy");
        if (sec) sec.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
    if (els.lastPullBtn) {
      els.lastPullBtn.addEventListener("click", () => {
        setAboutOpen(true, false);
        const sec = $("aboutFreshness");
        if (sec) sec.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    }
    const replayTourBtn = $("replayTourBtn");
    if (replayTourBtn) {
      replayTourBtn.addEventListener("click", () => {
        if (window.__WTW_TOUR__ && typeof window.__WTW_TOUR__.start === "function") {
          window.__WTW_TOUR__.start("about", replayTourBtn);
        }
      });
    }

    els.optionsToggleBtn.addEventListener("click", () => {
      closeCsvMenu(false);
      if (state.aboutOpen) setAboutOpen(false, false);
      const open = els.optionsShelf.hidden;
      if (open && els.sitesDrawer && els.sitesDrawer.classList.contains("open")) {
        els.sitesDrawer.classList.remove("open");
        els.mobileSitesToggle.setAttribute("aria-expanded", "false");
      }
      els.optionsShelf.hidden = !open;
      els.optionsToggleBtn.setAttribute("aria-expanded", open ? "true" : "false");
    });

    els.mobileSitesToggle.addEventListener("click", () => {
      closeCsvMenu(false);
      if (state.aboutOpen) setAboutOpen(false, false);
      const open = !els.sitesDrawer.classList.contains("open");
      if (open && els.optionsShelf && !els.optionsShelf.hidden) {
        els.optionsShelf.hidden = true;
        els.optionsToggleBtn.setAttribute("aria-expanded", "false");
      }
      els.sitesDrawer.classList.toggle("open", open);
      els.mobileSitesToggle.setAttribute("aria-expanded", open ? "true" : "false");
    });

    const tabOrder = ["overview", "rarity", "records"];
    document.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab, false));
      btn.addEventListener("keydown", (evt) => {
        const idx = tabOrder.indexOf(btn.dataset.tab);
        if (evt.key === "ArrowRight") {
          evt.preventDefault();
          switchTab(tabOrder[(idx + 1) % tabOrder.length], true);
        } else if (evt.key === "ArrowLeft") {
          evt.preventDefault();
          switchTab(tabOrder[(idx - 1 + tabOrder.length) % tabOrder.length], true);
        } else if (evt.key === "Home") {
          evt.preventDefault();
          switchTab(tabOrder[0], true);
        } else if (evt.key === "End") {
          evt.preventDefault();
          switchTab(tabOrder[tabOrder.length - 1], true);
        }
      });
    });

    document.querySelectorAll("[data-mode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (state.mode === btn.dataset.mode) return;
        state.mode = btn.dataset.mode; state.selectedKey = null; state.rawFilter = null;
        trackEvent("change_filter", { filter_type: "taxonomy_mode", value: state.mode });
        buildGroups(); applyFilters(); syncUI(); renderAll(false);
      });
    });

    if (els.railBackGroupedBtn) {
      els.railBackGroupedBtn.addEventListener("click", () => {
        if (state.mode === "canonical") return;
        state.mode = "canonical"; state.selectedKey = null; state.rawFilter = null;
        trackEvent("change_filter", { filter_type: "taxonomy_mode", value: state.mode });
        buildGroups(); applyFilters(); syncUI(); renderAll(false);
      });
    }

    document.querySelectorAll("[data-cohort]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (state.cohort === btn.dataset.cohort) return;
        state.cohort = btn.dataset.cohort;
        trackEvent("change_filter", { filter_type: "era", value: state.cohort });
        buildCohortIndices(); buildGroups(); applyFilters(); syncUI(); renderAll(false);
        buildObservations(); renderObservation(false); restartObsTimer();
      });
    });

    if (els.obsPrevBtn) els.obsPrevBtn.addEventListener("click", () => { trackEvent("step_observation", { direction: "prev" }); stepObservation(-1); });
    if (els.obsNextBtn) els.obsNextBtn.addEventListener("click", () => { trackEvent("step_observation", { direction: "next" }); stepObservation(1); });
    if (els.obsPauseBtn) {
      els.obsPauseBtn.addEventListener("click", () => {
        state.obsPaused = !state.obsPaused;
        updateObsPauseBtn();
        restartObsTimer();
      });
    }
    if (els.obsJumpBtn) {
      els.obsJumpBtn.addEventListener("click", () => {
        const site = els.obsJumpBtn.dataset.site;
        if (!site) return;
        if (site === "__about__") {
          setAboutOpen(true, true);
          return;
        }
        if (state.mode !== "canonical") {
          state.mode = "canonical";
          buildGroups();
        }
        if (!state.filteredGroups.some((g) => g.key === site)) {
          state.tier = "all"; state.zone = "all"; state.search = "";
          els.locationSearch.value = "";
          applyFilters();
        }
        syncUI();
        selectLocation(site, true);
      });
    }
    if (els.obsStrip) {
      els.obsStrip.addEventListener("mouseenter", () => { state.obsHoverPaused = true; });
      els.obsStrip.addEventListener("mouseleave", () => { state.obsHoverPaused = false; });
      els.obsStrip.addEventListener("focusin", () => { state.obsHoverPaused = true; });
      els.obsStrip.addEventListener("focusout", () => { state.obsHoverPaused = false; });
    }

    els.railAllBtn.addEventListener("click", () => { state.tier = "all"; state.sort = "count_desc"; applyFilters(); syncUI(); renderList(); });
    els.railRareBtn.addEventListener("click", () => { state.tier = "rare"; state.sort = "count_asc"; applyFilters(); syncUI(); renderList(); });

    document.querySelectorAll("[data-tier]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.tier = btn.dataset.tier;
        if ((state.tier === "anomaly" || state.tier === "rare") && state.sort === "count_desc") state.sort = "count_asc";
        applyFilters(); syncUI(); renderList();
      });
    });

    let tmr = null;
    els.locationSearch.addEventListener("input", () => {
      clearTimeout(tmr);
      tmr = setTimeout(() => { state.search = els.locationSearch.value; applyFilters(); renderList(); }, 100);
    });

    els.zoneFilter.addEventListener("change", () => {
      state.zone = els.zoneFilter.value;
      trackEvent("change_filter", { filter_type: "zone", value: state.zone });
      applyFilters(); updateFilterDot(); renderList();
    });
    els.sortSelect.addEventListener("change", () => {
      state.sort = els.sortSelect.value;
      trackEvent("change_filter", { filter_type: "sort", value: state.sort });
      applyFilters(); updateFilterDot(); renderList();
    });
    if (els.recordsEraSelect) {
      els.recordsEraSelect.addEventListener("change", () => {
        state.recordsEra = els.recordsEraSelect.value;
        trackEvent("change_filter", { filter_type: "records_era", value: state.recordsEra });
        const g = state.groupMap.get(state.selectedKey);
        if (g) renderRecords(g);
      });
    }

    document.querySelectorAll("[data-agemode]").forEach((b) => {
      b.addEventListener("click", () => {
        state.ageMode = b.dataset.agemode;
        trackEvent("toggle_age_unit", { unit: state.ageMode });
        syncUI();
        if (els.ageLegendBaseline) {
          const baseLbl = state.cohort === "all" ? "County baseline" : `County baseline (${eraLabel()})`;
          els.ageLegendBaseline.textContent = state.ageMode === "count" ? `${baseLbl}, scaled to place n` : baseLbl;
        }
        const g = state.groupMap.get(state.selectedKey); if (g) renderAgeChart(g, ensureAgeStats(g));
      });
    });
    document.querySelectorAll("[data-spec]").forEach((b) => {
      b.addEventListener("click", () => {
        state.specMode = b.dataset.spec;
        trackEvent("toggle_rarity_view", { view: state.specMode });
        syncUI();
        const g = state.groupMap.get(state.selectedKey); if (g) renderSpectrumChart(g);
      });
    });
    document.querySelectorAll("[data-time]").forEach((b) => {
      b.addEventListener("click", () => {
        state.timeMode = b.dataset.time;
        trackEvent("toggle_time_view", { view: state.timeMode });
        syncUI();
        const g = state.groupMap.get(state.selectedKey);
        if (g) renderActiveSite();
      });
    });
    document.querySelectorAll("[data-scene]").forEach((b) => {
      b.addEventListener("click", () => {
        state.scenePref = b.dataset.scene;
        trackEvent("change_filter", { filter_type: "scene_light", value: state.scenePref });
        syncUI(); applyScene(false);
      });
    });

    if (els.caseTableBody) {
      els.caseTableBody.addEventListener("click", (evt) => {
        if (evt.target && evt.target.closest("a.case-link")) {
          trackEvent("open_case_external", { source: "me.lacounty.gov" });
        }
      });
    }
    const aatDetails = $("aboutAatDetails");
    if (aatDetails) {
      aatDetails.addEventListener("toggle", () => {
        if (aatDetails.open) trackEvent("open_aat_reference", { open: true });
      });
    }

    els.locationList.addEventListener("click", (evt) => {
      const row = evt.target.closest(".loc-row");
      if (row) selectLocation(row.dataset.key, false);
    });

    els.randomRareBtn.addEventListener("click", () => {
      if (state.aboutOpen) setAboutOpen(false, false);
      jumpRandomRare();
    });
    els.prevLocBtn.addEventListener("click", () => stepSelection(-1));
    els.nextLocBtn.addEventListener("click", () => stepSelection(1));

    els.exportCsvBtn.addEventListener("click", (evt) => {
      evt.stopPropagation();
      if (els.csvMenu.hidden) openCsvMenu();
      else closeCsvMenu(false);
    });
    els.exportSiteCsvBtn.addEventListener("click", () => exportCsv("site"));
    els.exportFilteredCsvBtn.addEventListener("click", () => exportCsv("filtered"));
    els.exportFullCsvBtn.addEventListener("click", () => exportCsv("full"));

    document.addEventListener("click", (evt) => {
      if (!els.csvMenu.hidden && !evt.target.closest(".csv-menu-wrap")) closeCsvMenu(false);
    });

    document.addEventListener("keydown", (evt) => {
      if (evt.key === "Escape") {
        if (!els.csvMenu.hidden) { evt.preventDefault(); closeCsvMenu(true); return; }
        if (!els.optionsShelf.hidden) {
          evt.preventDefault();
          els.optionsShelf.hidden = true;
          els.optionsToggleBtn.setAttribute("aria-expanded", "false");
          els.optionsToggleBtn.focus();
          return;
        }
        if (state.aboutOpen) {
          evt.preventDefault();
          setAboutOpen(false, true);
          return;
        }
      }
      if (state.tourOpen || state.aboutOpen) return;
      if (evt.target && /INPUT|SELECT|TEXTAREA/.test(evt.target.tagName)) return;
      if (evt.key === "[" || evt.key === "ArrowUp") { evt.preventDefault(); stepSelection(-1); }
      else if (evt.key === "]" || evt.key === "ArrowDown") { evt.preventDefault(); stepSelection(1); }
      else if (evt.key === "r" || evt.key === "R") jumpRandomRare();
    });
  }

  function renderAboutAatTable() {
    if (!els.aboutAatTableBody || !state.bundle) return;
    const b = state.bundle;
    const aat = b.aat || {};
    const places = (b.places || []).slice().sort((a, c) => a.localeCompare(c));
    els.aboutAatTableBody.innerHTML = places.map((name) => {
      const m = aat[name] || {};
      const uri = m.aatUri || (m.aatId ? `https://vocab.getty.edu/aat/${encodeURIComponent(m.aatId)}` : "");
      const idCell = m.aatId
        ? `<a class="case-link" href="${esc(uri)}" target="_blank" rel="noopener">aat:${esc(m.aatId)}</a>`
        : "—";
      const hier = (m.hierarchy || []).join(" › ");
      const labelCell = `${esc(m.aatLabel || "—")}${hier ? `<span class="about-aat-hier">${esc(hier)}</span>` : ""}`;
      const matchCell = m.status ? `<span class="aat-match-badge">${esc(m.status)}</span>` : "—";
      return `<tr><td>${esc(name)}</td><td>${idCell}</td><td>${labelCell}</td><td>${matchCell}</td></tr>`;
    }).join("");
  }

  async function init() {
    [
      "homeBrandBtn", "aboutToggleBtn", "aboutPage", "aboutBackTopBtn", "aboutBackFootBtn", "aboutAatTableBody", "explorerMain", "filtersActiveDot",
      "metaSubLine", "lastPullBtn", "lastPullLabel", "mobileSitesToggle", "sitesDrawer", "randomRareBtn", "optionsToggleBtn", "optionsShelf",
      "modeCanonicalBtn", "modeRawBtn", "zoneFilter", "sortSelect",
      "exportCsvBtn", "csvMenu", "exportSiteCsvBtn", "exportSiteMeta", "exportFilteredCsvBtn", "exportFilteredMeta", "exportFullCsvBtn", "exportFullMeta",
      "locationSearch", "railAllBtn", "railRareBtn", "railAllCount", "railRareCount", "railRawNotice", "railBackGroupedBtn", "locationList", "railFoot",
      "heroBannerImg", "heroBannerFade",
      "obsStrip", "obsIndex", "obsText", "obsJumpBtn", "obsPrevBtn", "obsPauseBtn", "obsNextBtn",
      "heroEyebrow", "heroTitle", "prevLocBtn", "nextLocBtn", "heroSentence",
      "agePctBtn", "ageCountBtn", "ageChart", "ageLegendActive", "ageLegendBaseline", "ageKnownMeta",
      "factIqr", "factRange", "factRarity", "factPeakMonth",
      "spectrumCaption", "specAgeFreqBtn", "specZipfBtn", "specRareBtn", "spectrumChart", "timePanelCaption", "timeMonthBtn", "timeYearBtn",
      "timePeakMeta", "calendarGrid", "calendarKey", "yearChart",
      "rawVariantsMeta", "rawVariantsCloud", "recordsEraSelect", "recordsTableMeta", "caseTableBody", "footerSource", "footerPrivacyBtn", "tooltip"
    ].forEach((id) => { els[id] = $(id); });

    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      state.obsPaused = true;
    }
    updateObsPauseBtn();

    const urlTime = new URLSearchParams(window.location.search).get("time");
    if (urlTime && SCENE_META[urlTime.toLowerCase()]) state.scenePref = urlTime.toLowerCase();

    initAnalytics();
    bindEvents();
    applyScene(true);
    setInterval(() => { if (state.scenePref === "auto") applyScene(false); }, 60000);
    if (window.location.hash === "#about") setAboutOpen(true, false);

    try {
      const raw = await loadBundle();
      state.bundle = normalizeLegacyBundleIfNeeded(raw);
      buildCohortIndices();
      buildGroups();
      applyFilters();
      syncUI();
      renderAll(false);
      renderAboutAatTable();
      buildObservations();
      renderObservation(false);
      restartObsTimer();
      window.__WTW_TOUR_API__ = {
        setTourOpen: (flag) => { state.tourOpen = !!flag; },
        switchTab: (tab) => switchTab(tab, false),
        setAboutOpen: (open) => { if (state.aboutOpen !== !!open) setAboutOpen(!!open, false); },
        setSitesDrawer: (open) => {
          if (!els.sitesDrawer || !els.mobileSitesToggle) return;
          els.sitesDrawer.classList.toggle("open", !!open);
          els.mobileSitesToggle.setAttribute("aria-expanded", open ? "true" : "false");
        },
        setOptionsShelf: (open) => {
          if (!els.optionsShelf || !els.optionsToggleBtn) return;
          els.optionsShelf.hidden = !open;
          els.optionsToggleBtn.setAttribute("aria-expanded", open ? "true" : "false");
        },
        ensureGroupedMode: () => {
          if (state.mode !== "canonical") {
            state.mode = "canonical";
            state.selectedKey = null;
            state.rawFilter = null;
            buildGroups();
            applyFilters();
            syncUI();
            renderAll(false);
          }
        },
        focusHeroTitle: () => {
          if (!els.heroTitle) return;
          els.heroTitle.setAttribute("tabindex", "-1");
          els.heroTitle.focus({ preventScroll: true });
        },
        trackEvent,
      };
      if (window.__WTW_TOUR__ && typeof window.__WTW_TOUR__.onDataReady === "function") {
        window.__WTW_TOUR__.onDataReady();
      }
    } catch (err) {
      els.heroTitle.textContent = "Data load failed";
      els.heroSentence.textContent = String(err.message || err);
      return;
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
