(() => {
  "use strict";

  const form = document.getElementById("landing-quickstart");
  if (!form) return;
  const storageKey = "ws-landing-quick-start-v1";
  const error = document.getElementById("quickstart-error");
  const submit = form.querySelector("[type=submit]");
  const currency = document.getElementById("quickstart-currency");
  const goal = document.getElementById("quickstart-goal");
  const goalCurrency = document.getElementById("quickstart-goal-currency");
  if (window.WSCurrencies?.accountingCodes?.length) {
    const labels = new Intl.DisplayNames(undefined, { type: "currency" });
    currency.replaceChildren(...window.WSCurrencies.accountingCodes.map(code =>
      new Option(`${code} – ${labels.of(code) || code}`, code)));
    currency.value = "KES";
  }
  const syncGoalCurrency = () => { if (goalCurrency) goalCurrency.textContent = currency.value || "KES"; };
  currency.addEventListener("change", syncGoalCurrency);
  syncGoalCurrency();
  goal.addEventListener("focus", () => { goal.value = goal.value.replace(/,/g, ""); });
  goal.addEventListener("blur", () => {
    const clean = goal.value.replace(/,/g, "").trim();
    if (/^\d+(?:\.\d{1,2})?$/.test(clean)) {
      goal.value = Number(clean).toLocaleString("en-US", { maximumFractionDigits: 2 });
    }
  });

  const referralParams = () => {
    const source = new URLSearchParams(location.search);
    const result = new URLSearchParams();
    for (const key of ["cf", "client_ref"]) if (source.has(key)) result.set(key, source.get(key));
    return result;
  };

  const dashboardUrl = () => {
    const params = referralParams();
    params.set("scratch", "showcase");
    params.set("quickStart", "1");
    return `/dashboard.html?${params.toString()}#step=couple`;
  };

  const showError = message => {
    error.textContent = message;
    error.hidden = false;
    submit.disabled = false;
    submit.textContent = "Continue to publish";
  };

  form.addEventListener("submit", event => {
    event.preventDefault();
    error.hidden = true;
    const names = document.getElementById("quickstart-names").value.trim();
    const weddingDate = document.getElementById("quickstart-date").value;
    const currency = document.getElementById("quickstart-currency").value;
    const rawTarget = goal.value.replace(/,/g, "").trim();
    const fundTarget = Number(rawTarget);
    const parsedDate = new Date(`${weddingDate}T00:00:00Z`);
    if (!names || names.length > 120) return showError("Enter the couple’s names (up to 120 characters).");
    if (!weddingDate || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== weddingDate) {
      return showError("Choose the wedding date to continue.");
    }
    if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(rawTarget) || !Number.isFinite(fundTarget) || fundTarget < 1 || fundTarget > 1000000000) {
      return showError("Enter a Wedding Fund goal between 1 and 1,000,000,000.");
    }
    const details = { version: 1, names, weddingDate, currency, fundTarget: rawTarget, requestKey: crypto.randomUUID(), expiresAt: Date.now() + 30 * 60 * 1000 };
    try { localStorage.setItem(storageKey, JSON.stringify(details)); }
    catch (_) { return showError("Your browser could not save these details for sign-in. Allow site storage and try again."); }
    submit.disabled = true;
    submit.textContent = "Preparing your wedding…";
    const dashboard = dashboardUrl();
    if (window.WS?.token?.()) {
      location.assign(dashboard);
    } else {
      location.assign(`/signin.html?next=${encodeURIComponent(dashboard)}`);
    }
  });
})();

