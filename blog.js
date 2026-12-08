(() => {
  "use strict";

  const cards = [...document.querySelectorAll(".journal-card")];
  const filters = [...document.querySelectorAll("[data-filter]")];
  const search = document.getElementById("journal-search");
  const empty = document.getElementById("journal-empty");
  let activeCategory = "all";

  function updateGuides() {
    const term = String(search?.value || "").trim().toLocaleLowerCase();
    let visible = 0;
    cards.forEach(card => {
      const categoryMatches = activeCategory === "all" || card.dataset.category === activeCategory;
      const searchMatches = !term || (card.dataset.search + " " + card.textContent).toLocaleLowerCase().includes(term);
      card.hidden = !(categoryMatches && searchMatches);
      if (!card.hidden) visible += 1;
    });
    if (empty) empty.hidden = visible !== 0;
  }

  filters.forEach(button => button.addEventListener("click", () => {
    activeCategory = button.dataset.filter || "all";
    filters.forEach(item => {
      const selected = item === button;
      item.classList.toggle("active", selected);
      item.setAttribute("aria-pressed", String(selected));
    });
    updateGuides();
  }));
  search?.addEventListener("input", updateGuides);

  const list = document.getElementById("fresh-list");
  const dateLabel = value => {
    if (!value) return "";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("en-KE", { month: "short", day: "numeric" }).format(date);
  };
  function showMessage(message, className) {
    if (!list) return;
    const p = document.createElement("p");
    p.className = className;
    p.textContent = message;
    list.replaceChildren(p);
  }

  async function loadFreshReads() {
    if (!list) return;
    try {
      const response = await fetch("/api/blog?action=trending", { headers: { Accept: "application/json" }, cache: "default" });
      if (!response.ok) throw new Error("The reading list is unavailable.");
      const data = await response.json();
      const reads = Array.isArray(data.reads) ? data.reads : [];
      if (!reads.length) {
        showMessage("Fresh links are taking a pause. Explore our original guides above in the meantime.", "fresh-empty");
        return;
      }
      const fragment = document.createDocumentFragment();
      reads.slice(0, 8).forEach(read => {
        let url;
        try {
          url = new URL(read.link);
          if (url.protocol !== "https:") return;
        } catch { return; }
        const link = document.createElement("a");
        link.className = "fresh-item";
        link.href = url.toString();
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        const copy = document.createElement("span");
        const title = document.createElement("span");
        title.className = "fresh-title";
        title.textContent = String(read.title || "").slice(0, 220);
        const source = document.createElement("span");
        source.className = "fresh-source";
        source.textContent = String(read.source || "Publisher").slice(0, 100);
        copy.append(title, source);
        link.appendChild(copy);
        if (read.publishedAt) {
          const time = document.createElement("time");
          time.dateTime = read.publishedAt;
          time.textContent = dateLabel(read.publishedAt);
          link.appendChild(time);
        }
        fragment.appendChild(link);
      });
      if (!fragment.childNodes.length) {
        showMessage("Fresh links are taking a pause. Explore our original guides above in the meantime.", "fresh-empty");
        return;
      }
      list.replaceChildren(fragment);
    } catch (error) {
      console.info("Wedding journal feed unavailable:", error.message);
      showMessage("Fresh links are taking a pause. Explore our original guides above in the meantime.", "fresh-empty");
    }
  }

  loadFreshReads();
})();
