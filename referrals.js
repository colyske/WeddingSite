(async function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const notice = text => { $("referral-notice").textContent = text; };

  if (!WS.token()) {
    location.replace("/signin.html?next=" + encodeURIComponent("/referrals.html"));
    return;
  }

  const formatDate = iso => {
    if (!iso) return "";
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  };

  const buildWhatsappPitch = (link, isSample) => {
    const actionLine = isSample
      ? `Explore the sample wedding and start your own page here:\n${link}`
      : `Start your wedding page here:\n${link}`;

    return `Hi! I thought this could make your wedding planning easier.\n\nYour page can be published in about 2 minutes with your names and wedding date, then personalized whenever you’re ready. It brings your wedding details and fun ways to contribute together in one place.\n\n${actionLine}\n\nI’m happy to help if you have questions.`;
  };

  const makeEmptyState = msg => {
    const div = document.createElement("div");
    div.style.cssText = "padding:1rem 1.15rem;border:1px dashed #d2c4a4;border-radius:10px;background:#fffdf8;color:#545d57;font-size:0.95rem;";
    div.textContent = msg;
    return div;
  };

  const makeMetricCard = ({ reference, badgeText, badgeTone, stats }) => {
    const card = document.createElement("div");
    card.style.cssText = "padding:1rem 1.15rem;border:1px solid #e6dcc3;border-radius:12px;background:#fffdf8;margin-bottom:0.75rem;";

    const top = document.createElement("div");
    top.style.cssText = "display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:0.5rem;margin-bottom:0.65rem;";

    const refEl = document.createElement("strong");
    refEl.style.cssText = "font-size:0.95rem;color:#203a31;";
    refEl.textContent = `Wedding #${reference}`;

    const badge = document.createElement("span");
    const tones = {
      active: "background:#e7eddf;color:#203a31;border:1px solid #b9c9ad;",
      pending: "background:#f6f1e4;color:#7a5c1e;border:1px solid #d8c39a;",
      ineligible: "background:#f5ecea;color:#8f3b2e;border:1px solid #dfb8b0;"
    };
    badge.style.cssText = `font-size:0.78rem;font-weight:700;padding:0.2rem 0.65rem;border-radius:999px;${tones[badgeTone] || tones.pending}`;
    badge.textContent = badgeText;

    top.append(refEl, badge);
    card.appendChild(top);

    const grid = document.createElement("div");
    grid.style.cssText = "display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:0.75rem;";

    for (const item of stats) {
      const box = document.createElement("div");
      box.style.cssText = "background:#fbf8f2;padding:0.65rem 0.85rem;border-radius:8px;border:1px solid #ece4d2;";
      const label = document.createElement("div");
      label.style.cssText = "font-size:0.78rem;color:#545d57;margin-bottom:0.2rem;";
      label.textContent = item.label;
      const val = document.createElement("div");
      val.style.cssText = `font-size:1.05rem;font-weight:700;color:${item.highlight ? "#203a31" : "#1f231f"};`;
      val.textContent = item.value;
      box.append(label, val);
      grid.appendChild(box);
    }

    card.appendChild(grid);
    return card;
  };

  let currentDirectLink = "";
  let currentSampleLink = "";

  function renderFacilitatorPayoutSummary(data) {
    const host = $("facilitator-payout-summary");
    host.replaceChildren();
    const balances = Array.isArray(data?.balances) ? data.balances : [];
    const payouts = Array.isArray(data?.payouts) ? data.payouts : [];
    if (!balances.length && !payouts.length) {
      host.textContent = "Your earnings will appear here as eligible contributions are confirmed.";
      return;
    }
    for (const balance of balances) {
      const card = document.createElement("div");
      card.style.cssText = "padding:.85rem 1rem;margin:.65rem 0;border:1px solid #e6dcc3;border-radius:10px;background:#fffdf8;";
      const title = document.createElement("strong");
      title.textContent = balance.currency + " earnings";
      card.appendChild(title);
      const grid = document.createElement("div");
      grid.style.cssText = "display:grid;grid-template-columns:repeat(auto-fit,minmax(135px,1fr));gap:.65rem;margin-top:.65rem;";
      for (const [label, key] of [["Earned", "earned_minor"], ["Paid", "paid_minor"], ["In progress", "reserved_minor"], ["Available", "available_minor"]]) {
        const item = document.createElement("div");
        const name = document.createElement("small");
        name.textContent = label;
        const value = document.createElement("div");
        value.style.fontWeight = "700";
        value.textContent = WSReferrals.money(balance[key] || "0", balance.currency);
        item.append(name, value);
        grid.appendChild(item);
      }
      card.appendChild(grid);
      host.appendChild(card);
    }
    if (payouts.length) {
      const heading = document.createElement("h4");
      heading.textContent = "Manual payout activity";
      host.appendChild(heading);
      for (const payout of payouts) {
        const row = document.createElement("p");
        const amount = WSReferrals.money(payout.amount_minor, payout.currency);
        const status = String(payout.status || "requested").replaceAll("_", " ");
        row.textContent = `${formatDate(payout.requested_at)} · ${amount} · ${status}`;
        row.style.cssText = "margin:.4rem 0;padding:.55rem .7rem;border-radius:8px;background:#fbf8f2;";
        host.appendChild(row);
      }
    }
  }

  async function load() {
    const summary = await WSReferrals.request("summary");
    const account = summary.account;

    $("referral-account").hidden = !account;
    $("referral-consent-form").hidden = account?.opted_in === true;
    $("facilitator-tips").hidden = account?.opted_in !== true;

    if (account) {
      try {
        renderFacilitatorPayoutSummary(await WSReferrals.request("manual-payout-summary"));
      } catch (error) {
        $("facilitator-payout-summary").textContent = error.message || "Payout information could not be loaded.";
      }
      $("referral-consent-status").textContent = account.opted_in
        ? `Active since ${formatDate(account.consent_at)}`
        : "Paused";

      try {
        const profile = await WSReferrals.request("facilitator-profile");
        $("facilitator-full-name").value = profile.fullName || "";
        $("facilitator-mpesa-number").value = profile.mpesaNumber || "";
      } catch (error) {
        $("facilitator-profile-status").textContent = error.message || "Your details could not be loaded.";
      }

      const shortCode = account.short_code || account.code;
      $("referral-short-code").textContent = shortCode || "Unavailable";
      currentDirectLink = account.opted_in ? `${location.origin}/dashboard.html?cf=${encodeURIComponent(shortCode)}` : "";
      currentSampleLink = account.opted_in ? `https://showcase-wedding.joinourwedding.site/?cf=${encodeURIComponent(shortCode)}` : "";

      $("showcase-referral-link").value = currentSampleLink;
      $("showcase-share-wrap").hidden = !account.opted_in;

      $("referral-link").value = currentDirectLink;

      $("referral-share-message").value = account.opted_in
        ? buildWhatsappPitch(currentSampleLink, true)
        : "";
      $("referral-share-message-wrap").hidden = !account.opted_in;

      $("showcase-referral-copy").disabled = !account.opted_in;
      $("referral-copy").disabled = !account.opted_in;
      $("referral-share-copy").disabled = !account.opted_in;
      $("referral-share-direct-copy").disabled = !account.opted_in;
      $("referral-withdraw").disabled = !account.opted_in;
    }

    const count = summary.referral_count || 0;
    $("referral-count").textContent = `${count} Referred ${count === 1 ? "Wedding" : "Weddings"}`;

    if (!Array.isArray(summary.weddings) || summary.weddings.length === 0) {
      $("referral-results").replaceChildren(
        makeEmptyState("No referred weddings yet. Share your Sample Wedding link with a couple or wedding committee to get your first one on the board!")
      );
    } else {
      $("referral-results").replaceChildren(...summary.weddings.map(row => {
        const badgeText = row.excluded_by_account_link
          ? "Not eligible (own/linked account)"
          : row.eligible
            ? "Active"
            : "Created before opt-in";
        const badgeTone = row.excluded_by_account_link ? "ineligible" : row.eligible ? "active" : "pending";

        const stats = row.currency
          ? [
              { label: "Total Funds Raised", value: WSReferrals.money(row.verified_basis_minor, row.currency) },
              { label: "Ambassador earnings", value: WSReferrals.money(row.held_estimate_minor, row.currency), highlight: true }
            ]
          : [
              { label: "Contributions", value: "Waiting for first contribution" }
            ];

        return makeMetricCard({ reference: row.reference, badgeText, badgeTone, stats });
      }));
    }

    if (!Array.isArray(summary.couple_basis_estimates)) {
      $("couple-basis-results").replaceChildren(
        makeEmptyState("Your earnings calculation is currently unavailable.")
      );
    } else if (summary.couple_basis_estimates.length === 0) {
      $("couple-basis-results").replaceChildren(
        makeEmptyState("Commission earned will appear here once your first referred wedding receives eligible contributions.")
      );
    } else {
      $("couple-basis-results").replaceChildren(...summary.couple_basis_estimates.map(row => {
        const badgeText = row.excluded_by_account_link
          ? "Not eligible"
          : row.eligible
            ? "Verified"
            : "Created before opt-in";
        const badgeTone = row.excluded_by_account_link ? "ineligible" : row.eligible ? "active" : "pending";

        const stats = [
          { label: "Net Eligible Contributions", value: WSReferrals.money(row.basis_minor, row.currency) },
          { label: "Ambassador earnings", value: WSReferrals.money(row.estimate_minor, row.currency), highlight: true }
        ];

        return makeMetricCard({ reference: row.reference, badgeText, badgeTone, stats });
      }));
    }
  }

  $("facilitator-profile-form").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = $("facilitator-profile-save");
    const status = $("facilitator-profile-status");
    button.disabled = true;
    status.textContent = "Saving…";
    try {
      const result = await WSReferrals.request("facilitator-profile", {
        fullName: $("facilitator-full-name").value.trim(),
        mpesaNumber: $("facilitator-mpesa-number").value.trim()
      });
      $("facilitator-full-name").value = result.fullName || "";
      $("facilitator-mpesa-number").value = result.mpesaNumber || "";
      status.textContent = "Your Brand Ambassador details are saved.";
      $("facilitator-name-check-status").textContent = "Save your number, then check the registered name with Safaricom.";
    } catch (error) {
      status.textContent = error.message || "Your details could not be saved. Please try again.";
    } finally {
      button.disabled = false;
    }
  });

  $("facilitator-name-check").addEventListener("click", async event => {
    const button = event.currentTarget;
    const status = $("facilitator-name-check-status");
    button.disabled = true;
    status.textContent = "Checking your saved M-Pesa number with Safaricom…";
    try {
      const result = await WSReferrals.request("facilitator-name-lookup", { confirmed: true });
      status.textContent = result.nameMatches === true
        ? `Safaricom’s registered name is ${result.maskedName} and matches your saved name.`
        : `The name in your Brand Ambassador details does not match the name Safaricom shows for this number. Check the spelling or use the number registered to you. Safaricom shows: ${result.maskedName}.`;
      if (result.nameMatches !== true) globalThis.WSFeedback?.toast("The name in your Brand Ambassador details doesn’t match Safaricom’s name for this number. Check your name or use your registered number.", true);
    } catch (error) {
      status.textContent = error.message || "Safaricom could not confirm this number. Check that it is registered on M-Pesa.";
      globalThis.WSFeedback?.toast(status.textContent, true);
    } finally { button.disabled = false; }
  });

  $("referral-consent-form").addEventListener("submit", async event => {
    event.preventDefault();
    if (!$("referral-consent").checked) return;
    const button = event.currentTarget.querySelector("button");
    button.disabled = true;
    try {
      await WSReferrals.request("consent", { optedIn: true, termsVersion: "client-referrals-v1" });
      await load();
      notice("You're active! Copy your Sample Wedding link or WhatsApp pitch below and share it with your first couple.");
    } catch (error) { notice(error.message); }
    finally { button.disabled = false; }
  });

  $("referral-withdraw").addEventListener("click", async () => {
    $("referral-withdraw").disabled = true;
    try {
      await WSReferrals.request("consent", { optedIn: false, termsVersion: "client-referrals-v1" });
      await load();
      notice("Your Brand Ambassador links are paused. Past referrals remain saved.");
    } catch (error) { notice(error.message); $("referral-withdraw").disabled = false; }
  });

  $("showcase-referral-copy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText($("showcase-referral-link").value); notice("Sample wedding link copied!"); }
    catch { notice("Clipboard unavailable. Select and copy the sample wedding link above."); }
  });

  $("referral-copy").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText($("referral-link").value); notice("Direct sign-up link copied!"); }
    catch { notice("Clipboard unavailable. Select and copy the direct link above."); }
  });

  $("referral-share-copy").addEventListener("click", async () => {
    try {
      const msg = buildWhatsappPitch(currentSampleLink, true);
      $("referral-share-message").value = msg;
      await navigator.clipboard.writeText(msg);
      notice("WhatsApp message (with Sample Wedding link) copied! Paste and send after the couple agrees.");
    } catch { notice("Clipboard unavailable. Select and copy the message above."); }
  });

  $("referral-share-direct-copy").addEventListener("click", async () => {
    try {
      const msg = buildWhatsappPitch(currentDirectLink, false);
      $("referral-share-message").value = msg;
      await navigator.clipboard.writeText(msg);
      notice("WhatsApp message (with Direct Sign-Up link) copied! Paste and send after the couple agrees.");
    } catch { notice("Clipboard unavailable. Select and copy the message above."); }
  });

  try { await load(); } catch (error) { notice(error.message); }
})();
