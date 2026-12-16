/* A private-to-the-browser preview of the public wedding cover and keepsake card. */
(function () {
  "use strict";
  const section = document.getElementById("keepsake");
  if (!section) return;
  const dialog = document.getElementById("keepsake-photo-dialog");
  const image = document.getElementById("keepsake-photo");
  const preview = document.getElementById("keepsake-preview");
  const card = document.getElementById("keepsake-card");
  let current = null;
  function setPhoto(url) {
    let safe = "";
    try { const parsed = new URL(url); if (parsed.protocol === "https:") safe = parsed.href; } catch {}
    preview.hidden = !safe;
    if (safe) { image.src = safe; image.alt = "Wedding cover photo"; }
    else image.removeAttribute("src");
  }
  preview.addEventListener("click", () => { if (!dialog.open && image.getAttribute("src")) dialog.showModal(); });
  image.addEventListener("error", () => {
    preview.hidden = true;
    if (dialog.open) dialog.close();
  });
  dialog.querySelector("button").addEventListener("click", () => dialog.close());
  document.getElementById("keepsake-print").addEventListener("click", () => {
    if (!current) return;
    document.body.classList.add("printing-keepsake");
    try { window.print(); } finally { document.body.classList.remove("printing-keepsake"); }
  });
  function validZone(zone) {
    try { new Intl.DateTimeFormat("en", { timeZone: zone || "Africa/Nairobi" }); return zone || "Africa/Nairobi"; }
    catch { return "Africa/Nairobi"; }
  }
  function render(wedding) {
    current = wedding;
    if (!current) return;
    section.hidden = false;
    document.getElementById("keepsake-names").textContent = current.couple_names || "Our wedding";
    const date = String(current.wedding_date || "").slice(0, 10);
    const parsed = new Date(date + "T12:00:00Z");
    document.getElementById("keepsake-date").textContent = Number.isNaN(parsed.getTime()) ? "" :
      parsed.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: validZone(current.time_zone), year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
    const part = type => parts.find(p => p.type === type)?.value;
    const today = [part("year"), part("month"), part("day")].join("-");
    document.getElementById("keepsake-stage").textContent = current.is_past || (date && date < today)
      ? "Celebration memories" : date === today ? "Wedding day" : "Coming celebration";
    card.setAttribute("aria-label", "Wedding keepsake card");
    setPhoto(current.cover_image_url);
  }
  document.addEventListener("ws:wedding", event => render(event.detail));
  if (window.WSCurrentWedding) render(window.WSCurrentWedding);
  window.WSWeddingKeepsake = { setPhoto };
})();
