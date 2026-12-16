/* Wedding list filters and workspace shortcuts. No private data is copied into navigation. */
(function () {
  "use strict";
  const grid = document.getElementById("weddings-grid");
  const filters = document.querySelector(".wedding-list-filters");
  if (grid && filters) {
    let selected = "all";
    function filter() {
      const cards = [...grid.querySelectorAll("[data-wedding-state]")];
      let visible = 0;
      for (const card of cards) {
        const match = selected === "all" || card.dataset.weddingState === selected;
        card.hidden = !match;
        if (match) visible++;
      }
      filters.querySelectorAll("[data-wedding-filter]").forEach(button =>
        button.setAttribute("aria-pressed", String(button.dataset.weddingFilter === selected)));
      document.getElementById("wedding-filter-status").textContent = visible + " shown";
      document.getElementById("wedding-filter-empty").hidden = visible > 0 || cards.length === 0;
    }
    filters.addEventListener("click", event => {
      const button = event.target.closest("[data-wedding-filter]");
      if (!button) return;
      selected = button.dataset.weddingFilter;
      filter();
    });
    new MutationObserver(filter).observe(grid, { childList: true });
    filter();
  }
  const workspace = document.getElementById("wedding-workspace");
  const overview = document.getElementById("workspace-overview");
  const controls = workspace?.querySelector(".workspace-controls");
  if (!workspace || !overview || !controls) return;
  const nav = document.createElement("nav");
  nav.className = "workspace-shortcuts";
  nav.setAttribute("aria-label", "Workspace shortcuts");
  const items = [
    ["workspace-overview", "Overview"], ["kyc-section", "Identity"],
    ["rsvps-section", "Guests"], ["campaigns-section", "Funds"],
    ["bids-section", "Music"], ["seating-section", "Seating"],
    ["withdrawals-section", "Payouts"], ["engage-section", "Insights"]
  ];
  for (const [id, label] of items) {
    const link = document.createElement("a");
    link.href = "#" + id;
    link.textContent = label;
    link.dataset.workspaceJump = id;
    if (id === "workspace-overview") link.setAttribute("aria-current", "location");
    nav.append(link);
  }
  overview.before(nav);
  function current(id) {
    nav.querySelectorAll("a").forEach(link => {
      if (link.dataset.workspaceJump === id) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
  }
  nav.addEventListener("click", event => {
    const link = event.target.closest("[data-workspace-jump]");
    if (!link) return;
    event.preventDefault();
    const id = link.dataset.workspaceJump;
    workspace.open = true;
    if (id === "workspace-overview") {
      history.replaceState(history.state, "", location.pathname + location.search + "#workspace-overview");
      overview.scrollIntoView({ block: "start" });
      current(id);
      return;
    }
    // Use the existing controls so draft restrictions and data loading still apply.
    const original = [...controls.querySelectorAll("a")].find(item => item.hash === "#" + id);
    if (original) original.click();
    if (location.hash === "#" + id) current(id);
  });
  let pending = false;
  function syncVisible() {
    pending = false;
    if (!workspace.open || !nav.getClientRects().length) return;
    const threshold = nav.getBoundingClientRect().bottom + 18;
    let selected = "workspace-overview";
    let closest = -Infinity;
    for (const [id] of items) {
      const panel = document.getElementById(id);
      if (!panel || panel.hidden || !panel.getClientRects().length) continue;
      const top = panel.getBoundingClientRect().top;
      if (top <= threshold && top > closest) { selected = id; closest = top; }
    }
    current(selected);
  }
  function schedule() {
    if (!pending) { pending = true; requestAnimationFrame(syncVisible); }
  }
  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule);
  workspace.addEventListener("toggle", schedule);
  function syncCurrent() {
    const id = location.hash.slice(1);
    if (items.some(item => item[0] === id)) current(id);
    schedule();
  }
  window.addEventListener("hashchange", syncCurrent);
  syncCurrent();
})();
