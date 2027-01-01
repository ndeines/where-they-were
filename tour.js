/* ==========================================================================
   FIRST-VISIT INTERFACE GUIDE — Human-Editable Config & Controller
   --------------------------------------------------------------------------
   Powers the quiet bottom-right invitation card and 4-step walkthrough on
   https://wheretheywere.la/. Edit text or steps directly on GitHub anytime.
   Bump `version` to show the invitation again to returning visitors.
   ========================================================================== */

window.TOUR_CONFIG = {
  version: 1,
  storageKey: "wtw_tour_v1_seen",
  prompt: {
    title: "First time here?",
    body: "Exploring deaths brought to the LA County Medical Examiner (mostly 2000 onward).",
    cta: "Take tour →",
    dismissLabel: "Dismiss guide invitation",
  },
  steps: [
    {
      id: "header",
      title: "Top controls",
      body: "Jump to an uncommon place with Somewhere rare. Under Filters, switch eras, scene light, or Grouped (73) vs. Raw Entries. Download data with CSV, or visit About for gaps, privacy, and credits.",
      selectors: [".masthead-toolbar"],
      placement: "below",
      action: "header",
    },
    {
      id: "places",
      title: "Browse 73 places",
      body: "Start with any setting — from hospitals and homes to alleys, motels, and piers. Search by name or toggle Rare ≤15 to surface the least common places.",
      selectors: ["#sitesDrawer"],
      placement: "right",
      action: "places",
    },
    {
      id: "profile",
      title: "Ages, rarity & seasons",
      body: "Each place opens with a summary and its Age profile compared with the county baseline. Switch to Rarity & time to see how unusual the place is and its monthly or yearly patterns.",
      selectors: [".site-header", ".detail-tabs"],
      placement: "left",
      action: "profile",
    },
    {
      id: "records",
      title: "Original wording & cases",
      body: "Inspect the investigator phrases grouped into this place (capitalization is merged on chips; original spelling stays in the table). Select any wording chip to filter, filter by decade or oldest first, or open any Case # on me.lacounty.gov.",
      selectors: ["#tab-records", "#pane-records"],
      placement: "above",
      action: "records",
    },
  ],
};

(function () {
  "use strict";

  const cfg = window.TOUR_CONFIG || { steps: [] };
  const STORAGE_KEY = cfg.storageKey || "wtw_tour_v1_seen";

  let promptEl = null;
  let backdropEl = null;
  let ringEl = null;
  let dialogEl = null;
  let stepCounterEl = null;
  let titleEl = null;
  let bodyEl = null;
  let backBtn = null;
  let nextBtn = null;
  let skipBtn = null;
  let liveEl = null;

  let active = false;
  let stepIdx = 0;
  let openerEl = null;
  let rafId = null;

  function api() {
    return window.__WTW_TOUR_API__ || {};
  }

  function track(name, params) {
    if (typeof api().trackEvent === "function") api().trackEvent(name, params);
  }

  function isSeen() {
    try { return localStorage.getItem(STORAGE_KEY) === "1"; } catch (_) { return false; }
  }

  function markSeen() {
    try { localStorage.setItem(STORAGE_KEY, "1"); } catch (_) { /* ignore storage blocks */ }
  }

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function isMobile() {
    return window.innerWidth <= 860;
  }

  function removePrompt() {
    if (promptEl && promptEl.parentNode) promptEl.parentNode.removeChild(promptEl);
    promptEl = null;
  }

  function showPrompt() {
    if (promptEl || active) return;
    const p = cfg.prompt || {};
    const aside = document.createElement("aside");
    aside.className = "tour-prompt";
    aside.setAttribute("aria-label", "Site guide");
    aside.innerHTML =
      `<div class="tour-prompt-head">` +
      `<strong class="tour-prompt-title">${esc(p.title || "First time here?")}</strong>` +
      `<button type="button" class="tour-prompt-close" aria-label="${esc(p.dismissLabel || "Dismiss")}">&times;</button>` +
      `</div>` +
      `<p class="tour-prompt-body">${esc(p.body || "")}</p>` +
      `<button type="button" class="tour-prompt-cta">${esc(p.cta || "Take tour →")}</button>`;

    aside.querySelector(".tour-prompt-close").addEventListener("click", () => {
      markSeen();
      removePrompt();
      track("tour_prompt_dismiss", {});
    });
    aside.querySelector(".tour-prompt-cta").addEventListener("click", () => {
      markSeen();
      removePrompt();
      startTour("prompt", document.activeElement);
    });

    document.body.appendChild(aside);
    promptEl = aside;
  }

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function ensureShell() {
    if (dialogEl) return;

    backdropEl = document.createElement("div");
    backdropEl.className = "tour-backdrop";
    backdropEl.setAttribute("aria-hidden", "true");
    backdropEl.addEventListener("click", () => closeTour("skip"));

    ringEl = document.createElement("div");
    ringEl.className = "tour-ring";
    ringEl.setAttribute("aria-hidden", "true");

    dialogEl = document.createElement("div");
    dialogEl.className = "tour-dialog";
    dialogEl.setAttribute("role", "dialog");
    dialogEl.setAttribute("aria-modal", "true");
    dialogEl.setAttribute("aria-labelledby", "tourTitle");
    dialogEl.setAttribute("aria-describedby", "tourBody");
    dialogEl.innerHTML =
      `<div class="tour-dialog-head">` +
      `<span class="tour-counter" id="tourCounter">01 / 04</span>` +
      `<button type="button" class="tour-skip-btn" id="tourSkipBtn">Skip</button>` +
      `</div>` +
      `<h2 class="tour-title" id="tourTitle"></h2>` +
      `<p class="tour-body" id="tourBody"></p>` +
      `<div class="tour-actions">` +
      `<button type="button" class="tour-btn-secondary" id="tourBackBtn">Back</button>` +
      `<button type="button" class="tour-btn-primary" id="tourNextBtn">Next &rarr;</button>` +
      `</div>` +
      `<div class="sr-only" aria-live="polite" id="tourLive"></div>`;

    document.body.appendChild(backdropEl);
    document.body.appendChild(ringEl);
    document.body.appendChild(dialogEl);

    stepCounterEl = dialogEl.querySelector("#tourCounter");
    titleEl = dialogEl.querySelector("#tourTitle");
    bodyEl = dialogEl.querySelector("#tourBody");
    backBtn = dialogEl.querySelector("#tourBackBtn");
    nextBtn = dialogEl.querySelector("#tourNextBtn");
    skipBtn = dialogEl.querySelector("#tourSkipBtn");
    liveEl = dialogEl.querySelector("#tourLive");

    skipBtn.addEventListener("click", () => closeTour("skip"));
    backBtn.addEventListener("click", () => {
      if (stepIdx > 0) goToStep(stepIdx - 1);
    });
    nextBtn.addEventListener("click", () => {
      if (stepIdx >= cfg.steps.length - 1) closeTour("complete");
      else goToStep(stepIdx + 1);
    });

    dialogEl.addEventListener("keydown", (evt) => {
      if (evt.key === "Escape") {
        evt.preventDefault();
        closeTour("skip");
        return;
      }
      if (evt.key === "Tab") {
        const focusables = Array.from(dialogEl.querySelectorAll("button:not([disabled])"))
          .filter((el) => el.offsetParent !== null);
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (evt.shiftKey && document.activeElement === first) {
          evt.preventDefault();
          last.focus();
        } else if (!evt.shiftKey && document.activeElement === last) {
          evt.preventDefault();
          first.focus();
        }
      }
    });
  }

  function setPageInert(flag) {
    const shell = document.querySelector(".page-shell");
    if (!shell) return;
    if (flag) {
      shell.setAttribute("inert", "");
      shell.setAttribute("aria-hidden", "true");
    } else {
      shell.removeAttribute("inert");
      shell.removeAttribute("aria-hidden");
    }
  }

  function computeTargetRect(selectors) {
    let top = Infinity, left = Infinity, right = -Infinity, bottom = -Infinity;
    let found = false;
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      found = true;
      top = Math.min(top, r.top);
      left = Math.min(left, r.left);
      right = Math.max(right, r.right);
      bottom = Math.max(bottom, r.bottom);
    }
    if (!found) return null;
    // Clamp tall regions (like full Records pane or mobile rail) cleanly to viewport
    const vw = window.innerWidth, vh = window.innerHeight;
    const cTop = Math.max(6, top);
    const cLeft = Math.max(6, left);
    const cRight = Math.min(vw - 6, right);
    const cBottom = Math.min(vh - (isMobile() ? 185 : 10), bottom);
    return {
      top: cTop,
      left: cLeft,
      right: cRight,
      bottom: Math.max(cTop + 36, cBottom),
      width: Math.max(40, cRight - cLeft),
      height: Math.max(36, Math.max(cTop + 36, cBottom) - cTop),
      rawTop: top,
    };
  }

  function positionSpotlight(step) {
    if (!active || !ringEl || !dialogEl) return;
    const rect = computeTargetRect(step.selectors || []);
    const pad = 5;

    if (!rect) {
      ringEl.style.opacity = "0";
      dialogEl.style.top = "";
      dialogEl.style.left = "";
      return;
    }

    ringEl.style.opacity = "1";
    ringEl.style.top = `${Math.max(4, rect.top - pad)}px`;
    ringEl.style.left = `${Math.max(4, rect.left - pad)}px`;
    ringEl.style.width = `${Math.min(window.innerWidth - 8, rect.width + pad * 2)}px`;
    ringEl.style.height = `${Math.min(window.innerHeight - 8, rect.height + pad * 2)}px`;

    if (isMobile()) {
      dialogEl.style.top = "";
      dialogEl.style.left = "";
      dialogEl.style.right = "";
      dialogEl.style.bottom = "";
      dialogEl.classList.add("is-mobile");
      return;
    }

    dialogEl.classList.remove("is-mobile");
    const vw = window.innerWidth, vh = window.innerHeight;
    const dw = dialogEl.offsetWidth || 340;
    const dh = dialogEl.offsetHeight || 190;
    const gap = 14;
    let x, y;

    if (step.placement === "right" && rect.right + gap + dw <= vw - 12) {
      x = rect.right + gap;
      y = rect.top;
    } else if (step.placement === "left" && rect.left - gap - dw >= 12) {
      x = rect.left - gap - dw;
      y = rect.top;
    } else if (step.placement === "above" && rect.top - gap - dh >= 12) {
      x = rect.left;
      y = rect.top - gap - dh;
    } else if (step.placement === "below" && rect.bottom + gap + dh <= vh - 12) {
      x = rect.right - dw;
      if (x < 12) x = rect.left;
      y = rect.bottom + gap;
    } else if (rect.bottom + gap + dh <= vh - 12) {
      x = rect.left;
      y = rect.bottom + gap;
    } else if (rect.top - gap - dh >= 12) {
      x = rect.left;
      y = rect.top - gap - dh;
    } else {
      x = Math.max(12, vw - dw - 20);
      y = Math.max(12, vh - dh - 20);
    }

    x = Math.min(vw - dw - 12, Math.max(12, x));
    y = Math.min(vh - dh - 12, Math.max(12, y));
    dialogEl.style.top = `${y}px`;
    dialogEl.style.left = `${x}px`;
    dialogEl.style.right = "auto";
    dialogEl.style.bottom = "auto";
  }

  function applyStepAction(action) {
    const a = api();
    if (a.setAboutOpen) a.setAboutOpen(false);
    if (a.setOptionsShelf) a.setOptionsShelf(false);

    if (action === "header") {
      if (a.setSitesDrawer) a.setSitesDrawer(false);
      window.scrollTo({ top: 0, behavior: "auto" });
    } else if (action === "places") {
      if (a.ensureGroupedMode) a.ensureGroupedMode();
      if (isMobile() && a.setSitesDrawer) a.setSitesDrawer(true);
      else if (a.setSitesDrawer) a.setSitesDrawer(false);
    } else if (action === "profile") {
      if (a.setSitesDrawer) a.setSitesDrawer(false);
      if (a.switchTab) a.switchTab("overview");
    } else if (action === "records") {
      if (a.setSitesDrawer) a.setSitesDrawer(false);
      if (a.switchTab) a.switchTab("records");
    }
  }

  function scrollStepIntoView(step) {
    if (step.action === "header") return;
    if (step.action === "places" && isMobile()) return; // fixed mobile drawer
    const first = document.querySelector((step.selectors && step.selectors[0]) || "");
    if (!first) return;
    const behavior = prefersReducedMotion() ? "auto" : "smooth";
    first.scrollIntoView({ behavior, block: isMobile() ? "start" : "nearest" });
  }

  function scheduleReposition() {
    if (!active) return;
    cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(() => positionSpotlight(cfg.steps[stepIdx]));
  }

  function goToStep(idx) {
    if (!cfg.steps.length) return;
    stepIdx = Math.max(0, Math.min(cfg.steps.length - 1, idx));
    const step = cfg.steps[stepIdx];

    applyStepAction(step.action);
    scrollStepIntoView(step);

    const num = String(stepIdx + 1).padStart(2, "0");
    const tot = String(cfg.steps.length).padStart(2, "0");
    stepCounterEl.textContent = `${num} / ${tot}`;
    titleEl.textContent = step.title;
    bodyEl.textContent = step.body;
    backBtn.hidden = stepIdx === 0;
    nextBtn.textContent = stepIdx === cfg.steps.length - 1 ? "Done" : "Next →";
    liveEl.textContent = `Step ${stepIdx + 1} of ${cfg.steps.length}: ${step.title}`;

    positionSpotlight(step);
    setTimeout(() => positionSpotlight(step), prefersReducedMotion() ? 0 : 280);
    setTimeout(() => {
      if (active) nextBtn.focus({ preventScroll: true });
    }, 30);

    track("tour_step", { step_index: stepIdx + 1, step_id: step.id });
  }

  function startTour(trigger, sourceEl) {
    if (!cfg.steps.length) return;
    removePrompt();
    markSeen();
    ensureShell();
    openerEl = sourceEl || null;
    active = true;
    if (api().setTourOpen) api().setTourOpen(true);

    document.body.classList.add("tour-active");
    backdropEl.hidden = false;
    ringEl.hidden = false;
    dialogEl.hidden = false;
    setPageInert(true);

    track("tour_start", { trigger: trigger || "manual" });
    goToStep(0);
  }

  function closeTour(reason) {
    if (!active) return;
    const atStep = stepIdx + 1;
    active = false;
    if (api().setTourOpen) api().setTourOpen(false);

    setPageInert(false);
    document.body.classList.remove("tour-active");
    if (backdropEl) backdropEl.hidden = true;
    if (ringEl) ringEl.hidden = true;
    if (dialogEl) dialogEl.hidden = true;

    const a = api();
    if (a.setSitesDrawer) a.setSitesDrawer(false);
    if (a.setOptionsShelf) a.setOptionsShelf(false);

    if (reason === "complete") {
      if (a.switchTab) a.switchTab("overview");
      window.scrollTo({ top: 0, behavior: "auto" });
      track("tour_complete", {});
      if (a.focusHeroTitle) a.focusHeroTitle();
    } else {
      track("tour_skip", { at_step: atStep });
      if (openerEl && typeof openerEl.focus === "function" && openerEl.isConnected && openerEl.offsetParent !== null) {
        openerEl.focus({ preventScroll: true });
      } else if (a.focusHeroTitle) {
        a.focusHeroTitle();
      }
    }
    openerEl = null;
  }

  window.addEventListener("resize", scheduleReposition, { passive: true });
  window.addEventListener("scroll", scheduleReposition, { passive: true });

  window.__WTW_TOUR__ = {
    start: (trigger, el) => startTour(trigger || "manual", el),
    onDataReady: () => {
      const params = new URLSearchParams(window.location.search);
      const q = params.get("tour");
      if (q === "1") {
        startTour("query", null);
        return;
      }
      if (q === "0" || window.location.hash === "#about" || isSeen()) return;
      showPrompt();
    },
  };
})();
