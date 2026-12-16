(() => {
  "use strict";

  
  const filters = [...document.querySelectorAll("[data-filter]")];
  const search = document.getElementById("journal-search");
  const empty = document.getElementById("journal-empty");
  let activeCategory = "all";

  function updateGuides() {
    const term = String(search?.value || "").trim().toLocaleLowerCase();
    let visible = 0;
    document.querySelectorAll(".journal-card").forEach(card => {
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
      const response = await fetch("/wedding-reads", { headers: { Accept: "application/json" }, cache: "default" });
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

  async function loadPublishedGuides() {
    try {
      const response = await fetch("/api/guest?action=journal-list");
      if (!response.ok) return;
      const { articles } = await response.json();
      if (!Array.isArray(articles)) return;
      const grid = document.getElementById("journal-grid");
      if (!grid) return;
      const existing = new Set([...grid.querySelectorAll("a[href]")].map(a => a.getAttribute("href")));
      const fragment = document.createDocumentFragment();
      for (const article of articles) {
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(article.slug || "")) continue;
        const href = `/blog/${article.slug}`;
        if (existing.has(href)) continue;
        const card = document.createElement("article");
        card.className = "journal-card";
        card.dataset.category = article.category;
        card.dataset.search = [article.title, article.dek, ...(article.tags || [])].join(" ");
        const link = document.createElement("a");
        link.className = "journal-card-link";
        link.href = href;
        const art = document.createElement("div");
        art.className = "journal-card-art art-budget";
        const label = document.createElement("span");
        label.className = "art-label";
        label.textContent = "Wedding journal";
        art.appendChild(label);
        const copy = document.createElement("div");
        copy.className = "journal-card-copy";
        const meta = document.createElement("p");
        meta.className = "blog-kicker";
        meta.textContent = `${article.category} · ${Number(article.minutes) || 2} min read`;
        const title = document.createElement("h3");
        title.textContent = article.title;
        const dek = document.createElement("p");
        dek.textContent = article.dek;
        const read = document.createElement("span");
        read.className = "read-link";
        read.textContent = "Read the guide →";
        copy.append(meta, title, dek, read);
        link.append(art, copy);
        card.appendChild(link);
        fragment.appendChild(card);
      }
      grid.prepend(fragment);
      updateGuides();
    } catch { /* Existing guides remain available. */ }
  }

  void loadPublishedGuides();
  loadFreshReads();
})();
