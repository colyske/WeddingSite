/* Shared wedding navigation. Existing sections and payment forms remain in place. */
(function () {
  "use strict";
  const groups = [
    { id: "wedding-overview", label: "Overview", sections: ["welcome", "countdown-band", "past-banner", "story"] },
    { id: "wedding-day", label: "Wedding Day", sections: ["details", "venues", "prewedding"] },
    { id: "give-support", label: "Give & Support", sections: ["campaigns", "registry", "sponsors", "sponsor-tiers", "vip-section", "ledger"] },
    { id: "wedding-games", label: "Games", sections: ["daily-experience"] },
    { id: "wedding-music", label: "Music", sections: ["bids"] },
    { id: "wedding-rsvp", label: "RSVP", sections: ["rsvp", "ecard", "seating"] },
    { id: "wedding-guestbook", label: "Guestbook", sections: ["guestbook", "updates", "keepsake", "share-section"] },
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
  // Dynamic guestbook, sharing and travel sections are added after the guest data loads.
  new MutationObserver(records => {
    if (!records.some(record => (record.type === "childList" && record.target === main) ||
      (record.type === "attributes" && record.target.parentElement === main && record.target !== onward && record.target !== hub))) return;
    if (onward.parentElement === main && main.lastElementChild !== onward) main.append(onward);
    apply(active || "wedding-overview");
    refreshAvailability();
  }).observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  // The hub links to the original contribution tools, preserving their forms and permissions.
  const hub = document.createElement("section");
  hub.className = "wedding-give-hub";
  hub.setAttribute("aria-label", "Ways to give and support");
  hub.setAttribute("data-ws-tab-hidden", "");
  hub.innerHTML = '<p class="ws-hub-kicker">Wedding giving</p><h2>Give &amp; support</h2><p>Explore the ways to celebrate and support the couple.</p><div class="ws-hub-cards"></div>';
  const ways = [
    ["campaigns", "Wedding Fund", "Contribute to a wedding goal."],
    ["registry", "Gift registry", "Explore gifts and shared wishes."],
    ["bids", "Song requests", "Request a song for the celebration."],
    ["sponsors", "Sponsors", "Explore sponsorship opportunities."],
    ["sponsor-tiers", "Sponsor packages", "See available sponsorship packages."],
    ["vip-section", "VIP seating", "Explore available seating offers."],
    ["ledger", "Guest contributions", "See the celebration's thank-you list."]
  ];
  const cards = hub.querySelector(".ws-hub-cards");
  ways.forEach(([id, title, description]) => {
    const link = document.createElement("a");
    link.href = "#" + id;
    link.dataset.hubTarget = id;
    const strong = document.createElement("strong"), small = document.createElement("span");
    strong.textContent = title; small.textContent = description;
    link.append(strong, small);
    cards.append(link);
  });
  main.prepend(hub);
  const onward = document.createElement("nav");
  onward.className = "wedding-onward";
  onward.setAttribute("aria-label", "Continue to the next wedding section");
  const onwardLink = document.createElement("a");
  onward.append(onwardLink);
  main.append(onward);
  function updateNext() {
    const available = groups.filter(group => group.id === "wedding-overview" || group.sections.some(id => {
      const section = document.getElementById(id);
      return section && !section.hidden;
    }));
    const index = available.findIndex(group => group.id === active);
    const following = available[(index + 1) % available.length];
    onward.hidden = !following || following.id === active;
    if (following) {
      onwardLink.href = "#" + following.id;
      const label = (index === available.length - 1 ? "Back to " : "Next · ") + following.label + " →";
      if (onwardLink.textContent !== label) onwardLink.textContent = label;
    }
  }
  function updateHub() {
    hub.toggleAttribute("data-ws-tab-hidden", active !== "give-support");
    for (const link of cards.children) {
      const section = document.getElementById(link.dataset.hubTarget);
      link.hidden = !section || section.hidden;
    }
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
