export async function mountAdmin(el, { api, money, esc, role }) {
  if (!["owner", "superadmin"].includes(role)) {
    el.textContent = "Leadership access required.";
    return;
  }

  const call = async (action, body) => {
    const response = await api(`/api/admin?action=${encodeURIComponent(action)}`, body === undefined
      ? { cache: "no-store" }
      : { method: "POST", body: JSON.stringify(body) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Brand Ambassador payout request failed.");
    return data;
  };
  const notice = document.createElement("p");
  notice.setAttribute("role", "status");
  notice.setAttribute("aria-live", "polite");

  const statusName = state => String(state || "requested").replaceAll("_", " ");
  function render(data) {
    const facilitators = Array.isArray(data.facilitators) ? data.facilitators : [];
    el.innerHTML = `<h3>Brand Ambassador manual M-Pesa payouts</h3>
      <p>Commission follows each contribution’s recorded percentage. Create a request from the Brand Ambassador’s earned KES balance, then send it manually outside this site and record the actual M-Pesa reference. This never uses a couple’s wedding balance.</p>
      <p class="fine">Check the displayed recipient and amount before processing. If a transfer outcome is uncertain, place it on hold and do not resend.</p>`;
    el.appendChild(notice);
    if (!facilitators.length) {
      const empty = document.createElement("p");
      empty.textContent = "No Brand Ambassador accounts are available.";
      el.appendChild(empty);
      return;
    }

    for (const facilitator of facilitators) {
      const ksh = (facilitator.balances || []).find(item => item.currency === "KES");
      const available = Number(ksh?.available_minor || 0);
      const section = document.createElement("section");
      section.style.cssText = "margin:1rem 0;padding:1rem;border:1px solid #d8c39a;border-radius:12px;background:#fffdf8;";
      const heading = document.createElement("h4");
      heading.textContent = facilitator.full_name || "Brand Ambassador";
      section.appendChild(heading);
      const contact = document.createElement("p");
      contact.textContent = "M-Pesa: " + (facilitator.mpesa_number || "Not provided");
      section.appendChild(contact);

      const balanceList = document.createElement("p");
      balanceList.textContent = (facilitator.balances || []).map(item =>
        `${item.currency}: earned ${money(item.earned_minor, item.currency)}, paid ${money(item.paid_minor, item.currency)}, reserved ${money(item.reserved_minor, item.currency)}`
      ).join(" · ") || "No earned commission recorded yet.";
      section.appendChild(balanceList);

      if (available > 0 && facilitator.recipient_hash && facilitator.full_name && facilitator.mpesa_number) {
        const form = document.createElement("form");
        form.dataset.create = facilitator.user_id;
        form.dataset.recipientHash = facilitator.recipient_hash;
        form.style.cssText = "display:grid;grid-template-columns:minmax(150px,220px) 1fr;gap:.7rem;align-items:end;margin:.8rem 0;";
        form.innerHTML = `<label>Request amount (KES)<input name="amount" type="number" min="0.01" max="${(available / 100).toFixed(2)}" step="0.01" required></label>
          <label><input name="confirmed" type="checkbox" required> I confirm the amount and the displayed recipient details. This reserves commission for manual payout.</label>
          <button type="submit">Create payout request</button>`;
        section.appendChild(form);
      } else if (!facilitator.mpesa_number || !facilitator.full_name) {
        const missing = document.createElement("p");
        missing.textContent = "The Brand Ambassador must save a full name and M-Pesa number before a payout request can be created.";
        section.appendChild(missing);
      }

      const requests = Array.isArray(facilitator.payouts) ? facilitator.payouts : [];
      for (const payout of requests) {
        const article = document.createElement("article");
        article.style.cssText = "margin:.7rem 0;padding:.75rem;border:1px solid #ece4d2;border-radius:9px;background:#fbf8f2;";
        const state = payout.status || "requested";
        const summary = document.createElement("p");
        summary.textContent = `${money(payout.amount_minor, payout.currency)} · ${statusName(state)} · recipient ${payout.recipient_name} / ${payout.mpesa_number}`;
        article.appendChild(summary);

        if (["requested", "processing", "hold"].includes(state)) {
          const actionRow = document.createElement("div");
          actionRow.style.cssText = "display:flex;flex-wrap:wrap;gap:.5rem;align-items:end;";
          if (state === "requested") {
            actionRow.innerHTML = `<button type="button" data-payout-action="processing" data-id="${esc(payout.id)}">Confirm recipient &amp; prepare manual payment</button>
              <button type="button" class="ghost" data-payout-action="cancelled" data-id="${esc(payout.id)}">Cancel request</button>`;
          }
          if (state === "processing" || state === "hold") {
            actionRow.innerHTML = `<form data-paid="${esc(payout.id)}" style="display:flex;flex-wrap:wrap;gap:.5rem;align-items:end;">
                <label>M-Pesa transaction reference<input name="reference" maxlength="120" required></label>
                <label><input name="recipientConfirmed" type="checkbox" required> The completed transfer went to the expected recipient</label>
                <button type="submit">Record paid</button>
              </form>
              ${state === "processing" ? `<button type="button" class="ghost" data-payout-action="hold" data-id="${esc(payout.id)}">Place on hold</button>` : ""}`;
          }
          article.appendChild(actionRow);
        } else if (state === "paid") {
          const reference = document.createElement("p");
          reference.textContent = "M-Pesa reference: " + (payout.transaction_reference || "Recorded");
          article.appendChild(reference);
        }

        const history = Array.isArray(payout.history) ? payout.history : [];
        if (history.length) {
          const detail = document.createElement("details");
          const summaryLine = document.createElement("summary");
          summaryLine.textContent = "Payout history";
          detail.appendChild(summaryLine);
          const list = document.createElement("ul");
          for (const event of history) {
            const item = document.createElement("li");
            item.textContent = `${statusName(event.state)} · ${new Date(event.at).toLocaleString()}${event.reason ? ` · ${statusName(event.reason)}` : ""}`;
            list.appendChild(item);
          }
          detail.appendChild(list);
          article.appendChild(detail);
        }
        section.appendChild(article);
      }
      el.appendChild(section);
    }
  }

  async function refresh() {
    const data = await call("facilitator-payout-workspace");
    render(data);
  }

  el.addEventListener("submit", async event => {
    const form = event.target;
    if (form.matches("[data-create]")) {
      event.preventDefault();
      const amountText = form.elements.amount.value.trim();
      if (!/^\d+(?:\.\d{1,2})?$/.test(amountText)) return;
      const amountMinor = Math.round(Number(amountText) * 100);
      const submit = form.querySelector('button[type="submit"]');
      submit.disabled = true;
      notice.textContent = "Creating payout request…";
      try {
        await call("facilitator-payout-create", {
          facilitatorId: form.dataset.create, recipientHash: form.dataset.recipientHash,
          amountMinor, key: crypto.randomUUID(), confirmed: form.elements.confirmed.checked
        });
        notice.textContent = "Payout request created and commission reserved.";
        await refresh();
      } catch (error) {
        notice.textContent = error.message || "Payout request failed.";
        submit.disabled = false;
      }
      return;
    }
    if (form.matches("[data-paid]")) {
      event.preventDefault();
      if (!window.confirm("Record Paid only after the manual M-Pesa transfer is complete. If the outcome is uncertain, do not resend.")) return;
      const submit = form.querySelector('button[type="submit"]');
      submit.disabled = true;
      notice.textContent = "Recording the M-Pesa transfer…";
      try {
        await call("facilitator-payout-action", {
          payoutId: form.dataset.paid, key: crypto.randomUUID(), action: "paid",
          reference: form.elements.reference.value.trim(),
          recipientConfirmed: form.elements.recipientConfirmed.checked, confirmed: true
        });
        notice.textContent = "Manual payout recorded.";
        await refresh();
      } catch (error) {
        notice.textContent = error.message || "Could not record the payout.";
        submit.disabled = false;
      }
    }
  });

  el.addEventListener("click", async event => {
    const button = event.target.closest("[data-payout-action]");
    if (!button) return;
    const action = button.dataset.payoutAction;
    if (action === "processing" && !window.confirm("Confirm the unchanged recipient name and M-Pesa number before manually sending the payout.")) return;
    if (action === "cancelled" && !window.confirm("Cancel this payout request? This releases the reserved commission.")) return;
    if (action === "hold" && !window.confirm("Hold this payout. If a transfer may already have occurred, do not send again.")) return;
    button.disabled = true;
    notice.textContent = "Updating payout status…";
    try {
      await call("facilitator-payout-action", {
        payoutId: button.dataset.id, key: crypto.randomUUID(), action,
        reason: action === "hold" ? "outcome_uncertain" : undefined,
        recipientConfirmed: action === "processing", confirmed: true
      });
      notice.textContent = action === "processing" ? "Payout is ready for manual processing." : action === "cancelled" ? "Payout request cancelled." : "Payout placed on hold.";
      await refresh();
    } catch (error) {
      notice.textContent = error.message || "Could not update payout status.";
      button.disabled = false;
    }
  });

  try { await refresh(); }
  catch (error) { el.textContent = error.message || "Brand Ambassador payout workspace could not be loaded."; }
}
