(() => {
  const rateStatus = document.getElementById("facilitator-rate-status");
  const reward = document.getElementById("facilitator-reward");
  const earningLead = document.getElementById("facilitator-earning-lead");
  const generalLead = document.getElementById("facilitator-general-lead");
  async function loadRate() {
    try {
      const response = await fetch("/api/referrals?action=public-rate", { headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error("Rate unavailable");
      const p = await response.json();
      if (!p.enabled || !Number.isInteger(p.ambassador_share_basis_points) || p.ambassador_share_basis_points < 1) throw new Error("Rate unavailable");
      const share = p.ambassador_share_basis_points / 10000;
      const fee = Number(p.platform_fee_basis_points) / 10000;
      document.querySelectorAll("[data-referral-rate]").forEach(el => {
        el.textContent = (share * 100).toLocaleString("en-KE", { maximumFractionDigits: 2 }) + "%";
      });
      document.querySelectorAll("[data-referral-amount]").forEach(el => {
        const gross = Number(el.dataset.referralAmount);
        el.textContent = "KSh " + (gross * fee * share).toLocaleString("en-KE", { maximumFractionDigits: 2 });
      });
      document.querySelectorAll("[data-referral-active]").forEach(el => { el.hidden = false; });
      reward.hidden = false; earningLead.hidden = false; generalLead.hidden = true; rateStatus.hidden = true;
    } catch {
      reward.hidden = true;
      document.querySelectorAll("[data-referral-active]").forEach(el => { el.hidden = true; });
      earningLead.hidden = true; generalLead.hidden = false;
      rateStatus.textContent = "The current ambassador share is unavailable right now. Please try again later.";
    }
  }
  if (rateStatus && reward && earningLead && generalLead) loadRate();
})();
