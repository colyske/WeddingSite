/* Shared wedding navigation. Existing sections and payment forms remain in place. */
(function () {
  "use strict";
  const groups = [
    { id: "wedding-overview", label: "Overview", sections: ["welcome", "countdown-band", "past-banner", "story", "campaigns", "wedding-spotlight", "updates"] },
    { id: "wedding-day", label: "Wedding Day", sections: ["details", "venues", "prewedding"] },
    { id: "give-support", label: "Give & Support", sections: ["registry", "sponsors", "sponsor-tiers", "ledger"] },
    { id: "wedding-games", label: "Games", sections: ["daily-experience"] },
    { id: "wedding-music", label: "Music", sections: ["bids"] },
    { id: "wedding-rsvp", label: "RSVP", sections: ["rsvp", "vip-section", "ecard", "seating"] },
    { id: "wedding-guestbook", label: "Guestbook", sections: ["guestbook", "keepsake", "share-section"] },
    { id: "travel-faq", label: "Travel & FAQ", sections: ["info-section"] }
  ];
  const sectionGroup = new Map(groups.flatMap(group => group.sections.map(id => [id, group.id])));
  const main = document.getElementById("wedding-content");
  const header = document.querySelector("nav.sticky-nav");
  if (!main || !header) return;
  const groupById = id => groups.find(group => group.id === id);
  const sectionOf = element => {
    while (element && element.parentElement !== main) element = element.parentElement;
    return element;
  };
  const groupFor = id => {
    if (groupById(id)) return id;
    if (sectionGroup.has(id)) return sectionGroup.get(id);
    const element = document.getElementById(id);
    return sectionGroup.get(sectionOf(element)?.id);
  };
  const hashId = () => {
    try { return decodeURIComponent(location.hash.slice(1)); } catch { return ""; }
  };
  const bar = document.createElement("nav");
  bar.className = "wedding-tabs";
  bar.setAttribute("aria-label", "Wedding sections");
  const scroller = document.createElement("div");
  scroller.className = "wedding-tabs-scroll";
  const previous = document.createElement("button"), next = document.createElement("button");
  for (const [button, direction, label] of [[previous, -1, "Scroll wedding sections left"], [next, 1, "Scroll wedding sections right"]]) {
    button.type = "button";
    button.className = "wedding-tabs-arrow";
    button.setAttribute("aria-label", label);
    button.textContent = direction < 0 ? "‹" : "›";
    button.addEventListener("click", () => scroller.scrollBy({ left: direction * scroller.clientWidth * .7, behavior: "smooth" }));
  }
  bar.append(previous, scroller, next);
  function updateArrows() {
    const overflow = scroller.scrollWidth > scroller.clientWidth + 2;
    bar.classList.toggle("has-overflow", overflow);
    previous.disabled = scroller.scrollLeft < 2;
    next.disabled = scroller.scrollLeft + scroller.clientWidth >= scroller.scrollWidth - 2;
  }
  scroller.addEventListener("scroll", updateArrows, { passive: true });
  window.addEventListener("resize", updateArrows);
  const links = new Map();
  groups.forEach(group => {
    const link = document.createElement("a");
    link.href = "#" + group.id;
    link.textContent = group.label;
    link.dataset.weddingTab = group.id;
    scroller.append(link);
    links.set(group.id, link);
  });
  scroller.addEventListener("keydown", event => {
    const link = event.target.closest("[data-wedding-tab]");
    if (!link || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const visible = [...links.values()].filter(item => !item.hidden);
    const index = visible.indexOf(link);
    const target = event.key === "Home" ? visible[0] : event.key === "End" ? visible.at(-1) :
      visible[(index + (event.key === "ArrowRight" ? 1 : -1) + visible.length) % visible.length];
    if (!target) return;
    event.preventDefault();
    target.focus({ preventScroll: true });
    navigate(target.dataset.weddingTab, true, false);
  });
  let active = "";
  function apply(id) {
    if (!groupById(id)) return false;
    active = id;
    for (const element of main.children) {
      const group = sectionGroup.get(element.id);
      if (group && group !== id) element.setAttribute("data-ws-tab-hidden", "");
      else element.removeAttribute("data-ws-tab-hidden");
    }
    links.forEach((link, key) => {
      if (key === id) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    updateHub();
    updateNext();
    const selected = links.get(id);
    const left = selected.getBoundingClientRect().left - scroller.getBoundingClientRect().left + scroller.scrollLeft;
    if (left < scroller.scrollLeft || left + selected.offsetWidth > scroller.scrollLeft + scroller.clientWidth)
      scroller.scrollTo({ left: Math.max(0, left - (scroller.clientWidth - selected.offsetWidth) / 2), behavior: "auto" });
    updateArrows();
    return true;
  }
  function reveal(id) {
    const group = groupFor(id);
    if (group && group !== active) apply(group);
    return !!group;
  }
  function scrollTarget(id, smooth) {
    const element = document.getElementById(id);
    const target = element || bar;
    if (element) {
      let parent = element.parentElement;
      while (parent && parent !== main) {
        if (parent.tagName === "DETAILS") parent.open = true;
        parent = parent.parentElement;
      }
      if (id === "updates") element.querySelector("details")?.setAttribute("open", "");
    }
    target.scrollIntoView({ block: "start", behavior: smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto" });
  }
  function navigate(id, push, smooth) {
    const group = groupFor(id);
    if (!group) return false;
    apply(group);
    initialTarget = "";
    if (push && location.hash !== "#" + id) history.pushState(null, "", "#" + encodeURIComponent(id));
    if (groupById(id)) {
      const top = id === "wedding-overview" ? 0 : marker.getBoundingClientRect().top + window.scrollY - header.getBoundingClientRect().height;
      window.scrollTo({ top: Math.max(0, top), behavior: smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto" });
    }
    else scrollTarget(id, smooth);
    return true;
  }
  const marker = document.createElement("span");
  marker.className = "wedding-tabs-marker";
  const countdown = document.getElementById("countdown-band");
  if (countdown?.parentElement === main) countdown.after(marker, bar);
  else header.after(marker, bar);
  document.body.classList.add("ws-tabs-ready");
  function placeBar() {
    const countdown = document.getElementById("countdown-band");
    if (countdown?.parentElement === main && countdown.nextElementSibling !== marker) countdown.after(marker, bar);
  }
  document.addEventListener("ws:sections-ordered", placeBar);
  function measure() {
    const height = header.getBoundingClientRect().height;
    document.documentElement.style.setProperty("--ws-header-height", height + "px");
    document.documentElement.style.setProperty("--ws-tab-extra", Math.max(0, height - 76) + "px");
  }
  measure();
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(measure).observe(header);
  else window.addEventListener("resize", measure);
  document.addEventListener("click", event => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest("a[href]");
    if (!link) return;
    const href = link.getAttribute("href");
    if (!href || !href.startsWith("#") || href.includes("=")) return;
    let id;
    try { id = decodeURIComponent(href.slice(1)); } catch { return; }
    if (!groupFor(id)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    navigate(id, true, true);
  }, true);
  function followHash() {
    const id = hashId();
    if (groupFor(id)) navigate(id, false, false);
    else if (!id || id === "top") apply("wedding-overview");
  }
  window.addEventListener("popstate", followHash);
  window.addEventListener("hashchange", followHash);
  // Refresh only when a section's availability actually changes. Ignore our own
  // navigation and spotlight mutations to keep the page responsive.
  let refreshQueued = false;
  function queueRefresh() {
    if (refreshQueued) return;
    refreshQueued = true;
    requestAnimationFrame(() => {
      refreshQueued = false;
      apply(active || "wedding-overview");
      refreshAvailability();
    });
  }
  new MutationObserver(records => {
    if (records.some(record => record.type === "attributes" &&
      record.target.parentElement === main && sectionGroup.has(record.target.id))) queueRefresh();
  }).observe(main, { subtree: true, attributes: true, attributeFilter: ["hidden"] });
  document.addEventListener("ws:extras-ready", queueRefresh);
  document.addEventListener("ws:preview-ready", queueRefresh);
  // Keep giving tools in their own sections without a second navigation card grid.
  const hub = null;
  const sponsor = document.getElementById("sponsors");
  const tiers = document.getElementById("sponsor-tiers");
  if (sponsor && tiers && tiers.parentElement !== sponsor) {
    const heading = tiers.querySelector(":scope > h2, :scope > .section-heading h2");
    if (heading) {
      const sub = document.createElement("h3");
      sub.textContent = "Sponsorship packages";
      const wrapper = heading.closest(".section-heading");
      if (wrapper) wrapper.replaceWith(sub); else heading.replaceWith(sub);
      delete tiers.dataset.ed;
    }
    tiers.classList.add("ws-sponsor-packages");
    sponsor.append(tiers);
  }
  const spotlight = document.createElement("section");
  spotlight.id = "wedding-spotlight";
  spotlight.className = "card ws-overview-spotlight";
  spotlight.hidden = true;
  spotlight.innerHTML = '<div class="ws-spot-art" aria-hidden="true">✦<span>💐</span>✧</div><div class="ws-spot-content"><p class="ws-spot-kicker">✦ Wedding spotlight</p><h2>Today’s featured experience</h2><p class="ws-spot-description"></p><a class="btn" href="#daily-experience">Explore wedding games →</a></div>';
  const anchor = document.getElementById("campaigns") || document.getElementById("story");
  if (anchor) anchor.after(spotlight); else main.prepend(spotlight);
  function refreshSpotlight() {
    const games = document.getElementById("daily-experience");
    const cards = [...(games?.querySelectorAll(".fx-game-card") || [])];
    const visible = !!games && !games.hidden && cards.length > 0;
    if (spotlight.hidden !== !visible) spotlight.hidden = !visible;
    if (!visible) return;
    const day = Math.floor((Date.now() + 3 * 3600000) / 86400000);
    const chosen = cards[day % cards.length];
    const title = chosen.querySelector("strong")?.textContent || "Wedding games";
    const description = chosen.querySelector("small")?.textContent || "Explore a playful way to celebrate.";
    const label = spotlight.querySelector("h2");
    if (label.textContent !== title) label.textContent = title;
    const detail = spotlight.querySelector(".ws-spot-description");
    if (detail.textContent !== description) detail.textContent = description;
    spotlight.querySelector("a").dataset.gameKind = chosen.dataset.gameKind || "";
  }
  spotlight.querySelector("a").addEventListener("click", event => {
    event.preventDefault();
    navigate("daily-experience", true, true);
    const kind = spotlight.querySelector("a").dataset.gameKind;
    const card = [...document.querySelectorAll(".fx-game-card")].find(c => c.dataset.gameKind === kind);
    if (card) card.open = true;
  });
  document.addEventListener("ws:wedding", queueRefresh);
  document.addEventListener("ws:extras-ready", refreshSpotlight);
  new MutationObserver(() => queueRefresh()).observe(document.getElementById("daily-experience"), {childList:true, subtree:false, attributes:true, attributeFilter:["hidden"]});
  refreshSpotlight();
  // Horizontal sponsor gallery with native touch scrolling.
  const gallery = document.getElementById("sponsors-display");
  if (gallery && !gallery.parentElement.querySelector(".ws-sponsor-carousel-controls")) {
    const controls = document.createElement("div");
    controls.className = "ws-sponsor-carousel-controls";
    controls.setAttribute("aria-label", "Sponsor carousel");
    for (const [direction, label] of [[-1,"Previous sponsors"],[1,"Next sponsors"]]) {
      const button = document.createElement("button");
      button.type = "button"; button.textContent = direction < 0 ? "‹" : "›";
      button.setAttribute("aria-label", label);
      button.addEventListener("click", () => gallery.scrollBy({left:direction * Math.max(220, gallery.clientWidth * .75), behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth"}));
      controls.append(button);
    }
    gallery.before(controls);
    gallery.setAttribute("tabindex", "0");
    gallery.setAttribute("aria-label", "Sponsors, scroll horizontally");
  }
  const onward = document.createElement("nav");
  onward.className = "wedding-onward";
  onward.setAttribute("aria-label", "Continue to the next wedding section");
  const onwardLink = document.createElement("a");
  onward.append(onwardLink);
  main.append(onward);
  function placeOnward() {
    const visible = [...main.children].filter(el => el !== onward && !el.hidden && !el.hasAttribute("data-ws-tab-hidden") && sectionGroup.get(el.id) === active);
    const last = visible.at(-1);
    if (last && last.nextElementSibling !== onward) last.after(onward);
  }
  function updateNext() {
    const available = groups.filter(group => group.id === "wedding-overview" || group.sections.some(id => {
      const section = document.getElementById(id);
      return section && !section.hidden;
    }));
    const index = available.findIndex(group => group.id === active);
    const following = available[(index + 1) % available.length];
    placeOnward();
    onward.hidden = !following || following.id === active;
    if (following) {
      onwardLink.href = "#" + following.id;
      const label = (index === available.length - 1 ? "Back to " : "Next · ") + following.label + " →";
      if (onwardLink.textContent !== label) onwardLink.textContent = label;
    }
  }
  function updateHub() {
    refreshSpotlight();
  }
  let initialTarget = hashId();
  function refreshAvailability() {
    placeBar();
    updateHub();
    updateNext();
    for (const group of groups) {
      const link = links.get(group.id);
      const available = group.id === "wedding-overview" || group.sections.some(id => {
        const section = document.getElementById(id);
        return section && !section.hidden;
      });
      link.hidden = !available && group.id !== active;
    }
    if (initialTarget) {
      const target = document.getElementById(initialTarget);
      if (target && !target.hidden && !sectionOf(target)?.hidden && groupFor(initialTarget) === active) {
        const id = initialTarget;
        initialTarget = "";
        requestAnimationFrame(() => scrollTarget(id, false));
      }
    }
  }
  document.addEventListener("ws:preview-ready", refreshAvailability);
  document.addEventListener("ws:extras-ready", refreshAvailability);
  document.addEventListener("ws:private-preview-ready", refreshAvailability);
  document.addEventListener("ws:extras-ready", updateHub);
  document.addEventListener("ws:wedding", updateHub);
  document.addEventListener("ws:private-preview-ready", updateHub);
  window.WSWeddingTabs = { reveal, navigate, get active() { return active; } };
  apply(groupFor(hashId()) || "wedding-overview");
  refreshAvailability();
  if (groupById(hashId())) requestAnimationFrame(() => navigate(hashId(), false, false));
})();
