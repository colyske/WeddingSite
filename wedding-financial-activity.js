/* Private, read-only wedding financial activity. */
(function () {
  "use strict";
  const root = document.getElementById("workspace-overview");
  const weddingId = new URLSearchParams(location.search).get("id");
  if (!root || !weddingId || !window.WS?.api) return;
  const panel = document.createElement("section");
  panel.className = "workspace-fund-glance financial-activity";
  panel.setAttribute("aria-label", "Private financial activity");
  panel.innerHTML = `<div><p class="workspace-kicker">PRIVATE WORKSPACE</p><h3>Financial activity</h3>
    <p class="fine">Review recorded contributions and payout statuses. This view never sends money.</p></div>
    <div class="finance-controls"><button type="button" data-kind="contributions" aria-pressed="true">Contributions</button>
    <button type="button" data-kind="payouts" aria-pressed="false">Payouts</button>
    <button type="button" data-refresh>Refresh</button></div>
    <p data-status role="status" aria-live="polite"></p><div data-rows></div>
    <div class="finance-controls"><button type="button" data-prev>Previous</button><span data-page></span><button type="button" data-next>Next</button></div>`;
  root.append(panel);
  const q = sel => panel.querySelector(sel);
  let kind = "contributions", page = 0, request = 0, more = false, loading = false;
  function controls() {
    q("[data-prev]").disabled = loading || page === 0;
    q("[data-next]").disabled = loading || !more;
    q("[data-page]").textContent = "Page " + (page + 1);
    q("[data-refresh]").disabled = loading;
    panel.querySelectorAll("[data-kind]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.kind === kind)));
  }
  function render(rows) {
    const list = q("[data-rows]"); list.replaceChildren();
    if (!rows.length) return;
    const table = document.createElement("table"), head = table.createTHead().insertRow();
    for (const title of kind === "payouts" ? ["Payout", "Amount", "Status", "Date"] : ["Contribution", "Amount", "Status", "Date"]) {
      const th = document.createElement("th"); th.scope = "col"; th.textContent = title; head.append(th);
    }
    const body = table.createTBody();
    for (const row of rows) {
      const tr = body.insertRow();
      const amount = kind === "payouts" ? row.amount_minor : row.paid_amount_minor || row.pledged_amount_minor;
      const date = kind === "payouts" ? row.requested_at : row.created_at;
      const values = [kind === "payouts" ? "Payout " + String(row.id).slice(0, 8) : (row.stream_name || row.purchase_action || "Contribution"),
        WS.money(Number(amount || 0), row.currency, true), kind === "payouts" ? row.status : row.payment_status, date ? String(date).slice(0, 10) : "—"];
      values.forEach(value => { tr.insertCell().textContent = String(value || "—"); });
    }
    list.append(table);
  }
  async function load() {
    const ticket = ++request; loading = true; more = false; controls();
    q("[data-status]").textContent = "Loading financial activity…";
    q("[data-rows]").replaceChildren();
    try {
      const response = await WS.api(`/api/finance?action=activity&weddingId=${encodeURIComponent(weddingId)}&kind=${kind}&page=${page}&limit=20`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not load financial activity.");
      if (ticket !== request) return;
      more = data.hasMore === true; render(data.entries || []);
      q("[data-status]").textContent = data.entries?.length ? "Showing " + data.entries.length + " records." : "No records on this page.";
    } catch (error) {
      if (ticket !== request) return;
      q("[data-status]").textContent = error.message || "Financial activity is unavailable. Try Refresh.";
    } finally { if (ticket === request) { loading = false; controls(); } }
  }
  panel.addEventListener("click", event => {
    const b = event.target.closest("button"); if (!b) return;
    if (b.dataset.kind) { kind = b.dataset.kind; page = 0; }
    else if (b.hasAttribute("data-prev") && page > 0) page--;
    else if (b.hasAttribute("data-next") && more) page++;
    else if (!b.hasAttribute("data-refresh")) return;
    void load();
  });
  void load();
})();
