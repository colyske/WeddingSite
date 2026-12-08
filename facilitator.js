(() => {
  const rateStatus = document.getElementById("facilitator-rate-status");
  const reward = document.getElementById("facilitator-reward");
  const earningLead = document.getElementById("facilitator-earning-lead");
  const generalLead = document.getElementById("facilitator-general-lead");
  const formatRate = basisPoints => `${(basisPoints / 100).toFixed(2).replace(/\.?0+$/, "")}%`;

  async function loadRate() {
    try {
      const response = await fetch("/api/referrals?action=public-rate", {
        headers: { Accept: "application/json" }
      });
      if (!response.ok) throw new Error("Rate request failed.");
      const policy = await response.json();
      if (policy?.enabled !== true || !Number.isInteger(policy.rate_basis_points)
        || policy.rate_basis_points < 1 || policy.rate_basis_points > 10000) {
        throw new Error("Rate is unavailable.");
      }
      const rateText = formatRate(policy.rate_basis_points);
      document.querySelectorAll("[data-referral-rate]").forEach(element => {
        element.textContent = rateText;
      });
      document.querySelectorAll("[data-referral-active]").forEach(element => {
        element.hidden = false;
      });
      reward.hidden = false;
      earningLead.hidden = false;
      generalLead.hidden = true;
      rateStatus.hidden = true;
    } catch {
      reward.hidden = true;
      document.querySelectorAll("[data-referral-active]").forEach(element => {
        element.hidden = true;
      });
      earningLead.hidden = true;
      generalLead.hidden = false;
      rateStatus.textContent = "The current facilitator rate is unavailable right now. Please try again later.";
    }
  }

  if (rateStatus && reward && earningLead && generalLead) loadRate();
})();
