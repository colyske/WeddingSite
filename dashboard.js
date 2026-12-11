// Wedding drafts are created here; the shared editor guide handles all setup.
(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const DEFAULT_PALETTE = ["#244b3a", "#a9b5a2", "#be9b52", "#eee8d9"];
  const legacyAnswersKey = "ws-create-answers";
  const quickStartKey = "ws-landing-quick-start-v1";
  const createKey = "ws-create-request-key";
  const state = { submitting: false, created: null, weddings: null, weddingsError: "", notice: null };
  let referralDisclosure = null;
  let referralReady = false;
  let legacyAnswers = null;
  let quickStartDetails = null;

  const esc = value => String(value ?? "").replace(/[&<>"']/g, char =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
  const setNotice = (text, kind, target) => {
    state.notice = text ? { text, bad: kind === "bad" } : null;
    renderNotice();
    if (text && window.WSFeedback) WSFeedback.toast(text, kind === "bad");
    if (text && window.WSFeedback) WSFeedback.scrollTo(target || (kind === "bad" ? "notice" : "created"));
  };
  function renderNotice() {
    const element = $("notice");
    element.hidden = !state.notice;
    element.textContent = state.notice?.text || "";
    element.className = "notice" + (state.notice?.bad ? " bad" : "");
  }

  function readLegacyAnswers() {
    try {
      const saved = sessionStorage.getItem(legacyAnswersKey);
      if (!saved) return null;
      const draft = JSON.parse(saved);
      if (!draft.fields || !["names", "date", "timeZone", "location", "currency", "capacity"]
        .every(key => typeof draft.fields[key] === "string") ||
          !Array.isArray(draft.palette) || draft.palette.length !== 4 ||
          !draft.palette.every(color => /^#[0-9a-f]{6}$/i.test(color)) ||
          !Array.isArray(draft.venues) || !draft.venues.length ||
          draft.venues.some(venue => !venue || !["name", "time", "eventDate", "address", "map", "description"]
            .every(key => typeof venue[key] === "string"))) {
        throw new Error("The earlier saved answers have an unexpected format.");
      }
      return draft;
    } catch (error) {
      console.error("Could not read earlier wedding answers:", error);
      $("legacy-answer-notice").hidden = false;
      $("legacy-answer-notice").textContent =
        "This tab contains older setup answers that could not be read. They have not been deleted; keep this tab open while you decide how to continue.";
      return null;
    }
  }

  function prepareLegacyAnswerChoice() {
    legacyAnswers = readLegacyAnswers();
    if (!legacyAnswers) return;
    if (!$("couple-names").value && legacyAnswers.fields.names) $("couple-names").value = legacyAnswers.fields.names;
    if (!$("create-wedding-date").value && legacyAnswers.fields.date) $("create-wedding-date").value = legacyAnswers.fields.date;
    const notice = $("legacy-answer-notice");
    notice.hidden = false;
    const venueCount = legacyAnswers.venues.filter(venue =>
      venue.name || venue.time || venue.eventDate || venue.address || venue.map || venue.description).length;
    notice.innerHTML = `We found setup answers saved in this tab: ${esc(legacyAnswers.fields.date || "no date yet")}, ` +
      `${esc(legacyAnswers.fields.location || "no location yet")}, and ${venueCount} event(s). ` +
      `They stay here unless you choose to carry them into this wedding draft.`;
    const label = document.createElement("label");
    label.className = "legacy-answer-choice";
    label.innerHTML = '<input id="include-legacy-answers" type="checkbox" checked> Carry these saved answers into the new draft';
    notice.after(label);
  }

  function createRequestKey() {
    try {
      const existing = sessionStorage.getItem(createKey);
      if (existing && /^[0-9a-f-]{36}$/i.test(existing)) return existing;
      const created = crypto.randomUUID();
      sessionStorage.setItem(createKey, created);
      return created;
    } catch (error) {
      console.error("Create request key could not be saved:", error);
      return crypto.randomUUID();
    }
  }
  let requestKey = createRequestKey();
  const starterKey = "ws-starter-choice";
  let selectedStarter = null, pendingStarter = null, starterLoading = false, starterFailed = false;
  let capabilitiesRequest = null, platformCurrency = null, draftCurrencies = [], draftCurrencyCheck = Promise.resolve();
  let fundTargetEdited = false;
  function restoreLandingQuickStart() {
    if (new URLSearchParams(location.search).get("quickStart") !== "1") return;
    try {
      const saved = JSON.parse(localStorage.getItem(quickStartKey) || "null");
      if (!saved || saved.version !== 1 || !Number.isFinite(saved.expiresAt) || saved.expiresAt < Date.now() ||
          typeof saved.names !== "string" || !saved.names.trim() || saved.names.length > 120 ||
          typeof saved.weddingDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(saved.weddingDate) ||
          !Number.isFinite(Number(saved.fundTarget)) || Number(saved.fundTarget) < 1 || Number(saved.fundTarget) > 1000000000 ||
          !WSCurrencies.supportsAccounting(saved.currency) || !/^[0-9a-f-]{36}$/i.test(saved.requestKey || "")) {
        localStorage.removeItem(quickStartKey);
        return;
      }
      quickStartDetails = saved;
      requestKey = saved.requestKey;
      sessionStorage.setItem(createKey, requestKey);
      const prior = JSON.parse(sessionStorage.getItem(starterKey) || "null");
      if (prior && prior.requestKey !== requestKey) sessionStorage.removeItem(starterKey);
      $("couple-names").value = saved.names;
      $("create-wedding-date").value = saved.weddingDate;
      $("fund-target").value = formatFundTarget(saved.fundTarget);
      fundTargetEdited = true;
    } catch (error) { console.error("Could not restore landing wedding details:", error); }
  }
  restoreLandingQuickStart();
  function fetchCapabilities(force = false) {
    if (force || !capabilitiesRequest) capabilitiesRequest = (async () => {
      const response = await WS.api("/api/weddings?action=collection-capabilities");
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not check collection support.");
      if (!Array.isArray(data.currencies) || data.currencies.some(item =>
        !item || !WSCurrencies.supportsAccounting(item.code) || typeof item.name !== "string" ||
        !Array.isArray(item.methods) || !item.methods.length)) throw new Error("Collection currency support could not be verified.");
      return data;
    })();
    capabilitiesRequest.catch(() => { capabilitiesRequest = null; });
    return capabilitiesRequest;
  }
  // Destination defaults never select the source currency or grant collection readiness.
  function renderDraftCurrency() {
    const status = platformCurrency, note = $("create-currency-note");
    const choose = status?.configured === true && !status.supported;
    $("draft-currency-choice").hidden = false;
    $("draft-currency-retry").hidden = !(choose && !draftCurrencies.length) && !status?.unavailable;
    note.textContent = "Changing currency will not convert this amount. You can update it later.";
  }
  async function checkDraftCurrency(force = false) {
    const selected = $("draft-currency").value;
    try {
      const data = await fetchCapabilities(force);
      draftCurrencies = data.currencies;
      platformCurrency = data.defaultCurrency && typeof data.defaultCurrency === "object" ? data.defaultCurrency : { currency: null, configured: false, supported: false };
    } catch (error) {
      console.error("Could not check the platform default currency:", error);
      draftCurrencies = [];
      platformCurrency = { currency: null, configured: null, supported: false, unavailable: true };
    }
    const names = new Intl.DisplayNames(undefined, { type: "currency" });
    $("draft-currency").replaceChildren(new Option("Choose your wedding currency", ""),
      ...WSCurrencies.accountingCodes.map(code => new Option(`${code} - ${names.of(code)}`, code)));
    $("draft-currency").value = selected || (platformCurrency?.supported ? platformCurrency.currency : "USD");
    renderDraftCurrency();
    syncFundTarget();
  }
  function draftCurrency() {
    return $("draft-currency").value;
  }
  function defaultFundTarget(currency = draftCurrency()) {
    if (!selectedStarter) return "";
    let setup;
    if (selectedStarter.source?.styleSlug === "showcase-wedding") {
      setup = WSStarterSetup.showcase(selectedStarter.setup, currency);
    } else if (selectedStarter.inspirationId) {
      setup = WSStarterSetup.fictional(selectedStarter.inspirationId, currency);
    } else {
      setup = selectedStarter.setup;
    }
    return String(setup?.campaigns?.[0]?.goal || "");
  }
  function cleanFundTarget(value) {
    return String(value ?? "").replace(/,/g, "").trim();
  }
  function formatFundTarget(value) {
    const clean = cleanFundTarget(value);
    const match = clean.match(/^(\d+)(?:\.(\d{0,2}))?$/);
    if (!match) return String(value ?? "");
    const whole = Number(match[1]).toLocaleString("en-US");
    return whole + (match[2] !== undefined ? "." + match[2] : "");
  }
  function syncFundTarget() {
    const currency = draftCurrency();
    $("fund-target-currency").textContent = currency || "your currency";
    if (!fundTargetEdited) {
      const target = defaultFundTarget(currency);
      if (target) $("fund-target").value = formatFundTarget(target);
    }
  }
  function rememberStarter() {
    try { sessionStorage.setItem(starterKey, JSON.stringify({
      source: selectedStarter?.source, snapshot: selectedStarter,
      names: $("couple-names").value, weddingDate: $("create-wedding-date").value,
      fundTarget: $("fund-target").value, requestKey
    })); return true; }
    catch (error) {
      setNotice(`Could not keep your starter choice in this tab: ${error.message}. Enable tab storage before creating a draft so retries stay safe.`, "bad");
      return false;
    }
  }
  function starterConfig() {
    if (!selectedStarter) return null;
    const showcase = selectedStarter.source?.styleSlug === "showcase-wedding";
    const setup = showcase
      ? WSStarterSetup.showcase(selectedStarter.setup, draftCurrency())
      : selectedStarter.inspirationId
      ? WSStarterSetup.fictional(selectedStarter.inspirationId, draftCurrency())
      : WSStarterSetup.clone(selectedStarter.setup);
    const goal = cleanFundTarget($("fund-target").value);
    if (goal) {
      if (!Array.isArray(setup.campaigns)) setup.campaigns = [];
      if (!setup.campaigns.length) setup.campaigns.push({
        name: "Wedding Fund", purpose: "Help us celebrate our new chapter.",
        goal, enabled: true, milestones: []
      });
      const campaign = setup.campaigns[0];
      campaign.goal = goal;
      campaign.enabled = true;
      const goalValue = Number(goal);
      campaign.milestones = (campaign.milestones || []).map(milestone =>
        Number(milestone.target) > goalValue ? { ...milestone, target: goal } : milestone);
    }
    if (!showcase) setup.reviewed = false;
    return setup;
  }
  function renderStarterReview() {
    const item = pendingStarter || selectedStarter;
    const isDefaultPage = !pendingStarter && selectedStarter?.source?.styleSlug === "showcase-wedding";
    $("inspiration-selection").hidden = !item || isDefaultPage;
    $("apply-inspiration").hidden = !pendingStarter;
    $("keep-current-answers").hidden = !pendingStarter;
    $("starter-review").hidden = true;
    if (!item || isDefaultPage) return;
    $("inspiration-selection-copy").textContent = pendingStarter
      ? "Use this wedding page instead? Your saved answers will stay in this tab."
      : selectedStarter.inspirationId
        ? "This page has ready-made details you can change later."
        : "This wedding page is ready for you to personalize.";
  }
  async function chooseStarter(item, { restore = false } = {}) {
    selectedStarter = item; pendingStarter = null;
    if (!restore && !quickStartDetails) fundTargetEdited = false;
    syncFundTarget();
    if (!restore) {
      requestKey = crypto.randomUUID();
      try { sessionStorage.setItem(createKey, requestKey); } catch (error) { setNotice(error.message, "bad"); }
    }
    if ($("include-legacy-answers")) $("include-legacy-answers").checked = false;
    renderStarterReview();
    rememberStarter();
  }
  async function loadStarter(source) {
    if (source.inspirationId) {
      if (!WSInspiration.get(source.inspirationId)) throw new Error("That fictional inspiration style is unavailable.");
      return { source, inspirationId: source.inspirationId, ...WSInspiration.starter(source.inspirationId) };
    }
    if (typeof source.styleSlug !== "string" || !/^[a-z0-9-]{3,80}$/.test(source.styleSlug)) throw new Error("Choose an eligible public wedding.");
    const response = await fetch(`/api/guest?action=style&slug=${encodeURIComponent(source.styleSlug)}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "This public wedding is unavailable for reuse.");
    return { source, ...data.style, setup: WSStarterSetup.restoreEditable(data.style.setup) };
  }
  async function initializeStarter() {
    starterLoading = true; starterFailed = false; renderSubmit();
    try {
      let saved = null;
      try {
        const text = sessionStorage.getItem(starterKey);
        if (text) saved = JSON.parse(text);
      } catch (error) { throw new Error(`Could not restore this tab's starter selection: ${error.message}`); }
      const entry = new URLSearchParams(location.search);
      if (saved?.snapshot?.completed && !entry.has("style") && !entry.has("inspiration") && !entry.has("scratch")) saved = null;
      if (saved?.source) {
        if (!$("couple-names").value && typeof saved.names === "string") $("couple-names").value = saved.names;
        if (!$("create-wedding-date").value && /^\d{4}-\d{2}-\d{2}$/.test(saved.weddingDate || "")) $("create-wedding-date").value = saved.weddingDate;
        if (typeof saved.fundTarget === "string" && saved.fundTarget) {
          $("fund-target").value = formatFundTarget(saved.fundTarget);
          fundTargetEdited = true;
        }
        if (/^[0-9a-f-]{36}$/i.test(saved.requestKey || "")) requestKey = saved.requestKey;
        const snapshot = saved.snapshot;
        if (snapshot && Array.isArray(snapshot.palette) && snapshot.palette.length === 4 &&
            snapshot.palette.every(color => /^#[0-9a-f]{6}$/i.test(color)) &&
            Array.isArray(snapshot.venues) && snapshot.venues.length <= 30) {
          if (snapshot.setup) snapshot.setup = WSStarterSetup.restoreEditable(snapshot.setup);
          await chooseStarter(snapshot, { restore: true });
        } else await chooseStarter(await loadStarter(saved.source), { restore: true });
      }
      const params = new URLSearchParams(location.search);
      const inspirationId = params.get("inspiration"), styleSlug = params.get("style");
      if (inspirationId && styleSlug) throw new Error("Choose one starter source at a time.");
      if (inspirationId || styleSlug) {
        const initialNames = $("couple-names").value;
        const source = inspirationId ? { inspirationId } : { styleSlug };
        const sameSource = selectedStarter && saved && JSON.stringify(saved.source) === JSON.stringify(source);
        // A submitted request may already own a draft even if its source is no longer public.
        if (!sameSource || !selectedStarter.submittedPayload) {
          const item = await loadStarter(source);
          if (!sameSource) {
            if (legacyAnswers || initialNames || $("couple-names").value !== initialNames) {
              pendingStarter = item; renderStarterReview();
            } else await chooseStarter(item);
          }
        }
      } else if (params.get("scratch") === "showcase" || (!selectedStarter && !legacyAnswers)) {
        const source = { styleSlug: "showcase-wedding" };
        if (!selectedStarter || JSON.stringify(selectedStarter.source) !== JSON.stringify(source)) {
          await chooseStarter(await loadStarter(source));
        }
      }
      if (!selectedStarter?.submittedPayload) draftCurrencyCheck = checkDraftCurrency();
    } catch (error) { starterFailed = true; setNotice(`${error.message} Your existing answers are kept.`, "bad"); }
    finally {
      starterLoading = false;
      const params = new URLSearchParams(location.search);
      if (!selectedStarter && !pendingStarter && !params.has("style") && !params.has("inspiration")) {
        draftCurrencyCheck = checkDraftCurrency();
      }
      renderSubmit();
    }
  }
  $("apply-inspiration").addEventListener("click", () => chooseStarter(pendingStarter));
  $("keep-current-answers").addEventListener("click", () => { pendingStarter = null; renderStarterReview(); });
  $("draft-currency-retry").addEventListener("click", () => { draftCurrencyCheck = checkDraftCurrency(true); });
  $("couple-names").addEventListener("input", () => { if (selectedStarter) rememberStarter(); });
  $("create-wedding-date").addEventListener("change", () => { if (selectedStarter) rememberStarter(); });
  $("client-referral-decision").addEventListener("change", () => {
    if (quickStartDetails && referralReady && ["accept", "decline"].includes($("client-referral-decision").value)) {
      submitCreate({ preventDefault() {} });
    }
  });
  $("fund-target").addEventListener("focus", () => {
    $("fund-target").value = cleanFundTarget($("fund-target").value);
  });
  $("fund-target").addEventListener("input", () => {
    fundTargetEdited = true;
    if (selectedStarter) rememberStarter();
  });
  $("fund-target").addEventListener("blur", () => {
    $("fund-target").value = formatFundTarget($("fund-target").value);
    if (selectedStarter) rememberStarter();
  });
  $("draft-currency").addEventListener("change", () => {
    syncFundTarget();
    if (selectedStarter) rememberStarter();
  });

  async function loadReferralDisclosure() {
    referralReady = false;
    try { await WSReferrals.prepare(); }
    catch (error) {
      const newAccountOnly = /referral links can only be applied when creating a new account|only available during new account registration/i.test(String(error?.message || ""));
      if (window.WS.token() && newAccountOnly) {
        WSReferrals.clear();
        referralDisclosure = null;
        referralReady = true;
        $("client-referral-disclosure").hidden = true;
        $("client-referral-dismiss").hidden = true;
        setNotice("You're already signed in. This referral code only applies when creating a new account, so it won't be linked to this wedding. Your setup is unchanged; continue without referral.", "good");
        return;
      }
      $("client-referral-dismiss").hidden = false;
      throw error;
    }
    referralDisclosure = await WSReferrals.request("disclosure");
    $("client-referral-disclosure").hidden = !referralDisclosure.intent_id;
    if (referralDisclosure.intent_id) {
      const d = referralDisclosure;
      $("client-referral-details").textContent =
        `Someone shared a referral link with you. If you accept, they may earn ${d.enabled ? (d.rate_basis_points / 100).toFixed(2) : "0.00"}% of eligible contributions after the payments clear. Join Our Wedding pays this; it does not come out of your wedding fund. Payment fees still apply. You can continue without the referral. Terms: ${d.terms_version}.`;
    }
    referralReady = true;
    $("client-referral-dismiss").hidden = true;
  }

  $("client-referral-dismiss").addEventListener("click", async () => {
    WSReferrals.clear();
    if (!window.WS.token()) return location.replace("/signin.html");
    try {
      await loadReferralDisclosure();
      if (!window.WS.token()) location.replace("/signin.html?next=" + encodeURIComponent("/dashboard.html"));
      else setNotice("The unvalidated link was discarded. Any referral already captured still needs your accept-or-decline choice.", "good");
    } catch (error) { setNotice(error.message, "bad"); }
  });

  function renderSubmit() {
    $("create-submit").disabled = state.submitting || !!state.created || starterLoading;
    const instantPublish = quickStartDetails || selectedStarter?.source?.styleSlug === "showcase-wedding";
    $("create-submit").textContent = state.created
      ? (state.created.published ? "Wedding published" : "Page created")
      : state.submitting ? "Preparing your wedding…" : instantPublish ? "Publish my wedding" : "Continue to your wedding page";
  }

  function renderCreated() {
    const element = $("created");
    if (!state.created) { element.hidden = true; element.replaceChildren(); return; }
    element.hidden = false;
    const published = state.created.published === true;
    element.innerHTML = `<h2>${published ? "Your wedding is live" : "Your draft is ready"}</h2><p><strong>${esc(state.created.names)}</strong></p>` +
      `<p>${published ? "Your page is published. You can keep personalizing it in your editor whenever you’re ready." : "Your page is saved. You can review it in your editor and publish when it’s ready."}</p>` +
      `<a class="btn" href="/wedding.html?id=${encodeURIComponent(state.created.weddingId)}#step=couple">Open my wedding editor</a>`;
  }

  function renderWeddings() {
    const list = state.weddings;
    $("empty").hidden = list !== null && list.length > 0;
    $("empty").textContent = state.weddingsError ||
      (list === null ? "Loading your weddings…" : "Your wedding pages will appear here.");
    $("weddings-container").hidden = !list || list.length === 0;
    if (!list) return;
    $("weddings-grid").innerHTML = list.map(wedding => `
      <div class="card">
        <div class="top" style="margin-bottom:.5rem">
          <span class="tag ${wedding.published_at && !wedding.archived_at ? "live" : ""}">${statusLabel(wedding)}</span>
          <span class="fine">${esc(new Date(wedding.created_at).toLocaleDateString())}</span>
        </div>
        <h3>${esc(wedding.couple_names)}</h3>
        <p class="fine" style="margin:.5rem 0">${wedding.wedding_date ? "📅 " + esc(new Date(wedding.wedding_date).toLocaleDateString()) : "Add a date in Edit wedding"}
          ${wedding.public_location ? " · 📍 " + esc(wedding.public_location) : ""}</p>
        <p class="fine" style="margin:.5rem 0">👥 Up to ${esc(wedding.max_guest_capacity)} guests · ${esc(wedding.currency)}</p>
        <div class="swatches">${(wedding.palette || []).map(color =>
          `<span style="background:${esc(color)}"></span>`).join("")}</div>
        <div class="wedding-readiness" data-setup-progress="${esc(wedding.id)}"></div>
        ${wedding.couple_names?.trim() ? WSShare.panelHTML(WSShare.guestUrl(wedding.slug), { title: wedding.couple_names, published: !!wedding.published_at }) : ""}
        <div class="row" style="margin-top:1.25rem">
          <a class="btn" href="/wedding.html?id=${encodeURIComponent(wedding.id)}#step=couple">Edit wedding</a>
          <a class="btn btn-secondary" href="/wedding.html?id=${encodeURIComponent(wedding.id)}#wedding-workspace">Open wedding workspace</a>
          ${wedding.published_at && !wedding.archived_at ? `<button class="btn btn-secondary" type="button" data-unpublish-wedding="${esc(wedding.id)}">Unpublish wedding</button>` : ""}
        </div>
      </div>`).join("");
    $("weddings-grid").querySelectorAll("[data-unpublish-wedding]").forEach(button => {
      button.addEventListener("click", async () => {
        const weddingId = button.dataset.unpublishWedding;
        if (!window.confirm("Unpublish this wedding? Its guest site will go offline, but the draft and details will stay in your dashboard.")) return;
        button.disabled = true;
        try {
          const response = await WS.api("/api/weddings?action=unpublish", {
            method: "POST", body: JSON.stringify({ weddingId, confirmed: true })
          });
          const result = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(result.error || "Could not unpublish this wedding.");
          await loadWeddings();
          setNotice("Wedding unpublished. Its guest site is offline, and you can publish it again later.", "good");
        } catch (error) {
          button.disabled = false;
          setNotice(error.message || "Could not unpublish this wedding.", "bad");
        }
      });
    });
    for (const wedding of list) {
      const target = document.querySelector(`[data-setup-progress="${CSS.escape(String(wedding.id))}"]`);
      if (target && window.WSSetupProgress) {
        window.WSSetupProgress.render(target, wedding, {
          compact: true,
          editorUrl: `/wedding.html?id=${encodeURIComponent(wedding.id)}`
        });
      }
    }
  }

  function makeCreatePayload(names, includeSavedAnswers) {
    const saved = includeSavedAnswers ? legacyAnswers : null;
    const fields = saved?.fields || {};
    const venues = (saved?.venues || []).filter(venue =>
      venue.name.trim() || venue.time || venue.eventDate || venue.address.trim() || venue.map.trim() || venue.description.trim())
      .map(venue => ({
        name: venue.name.trim(), time: venue.time, eventDate: venue.eventDate || fields.date || null,
        address: venue.address.trim(), map: venue.map.trim(), description: venue.description.trim(),
        isMain: venue.id === saved.mainVenueId, kind: venue.kind === "pre" ? "pre" : "main"
      }));
    const payload = {
      requestKey,
      coupleNames: names.trim(),
      weddingDate: $("create-wedding-date").value || fields.date || null,
      timeZone: fields.timeZone || window.WSTime.browserZone(),
      location: String(fields.location || "").trim(),
      currency: fields.currency || draftCurrency(),
      maxCapacity: Number(fields.capacity || 150),
      palette: saved ? [...saved.palette] : [...DEFAULT_PALETTE],
      venues
    };
    if (selectedStarter) {
      const isShowcase = selectedStarter.source?.styleSlug === "showcase-wedding";
      Object.assign(payload, selectedStarter.source, {
        currency: fields.currency || draftCurrency(), palette: [...selectedStarter.palette],
        weddingDate: $("create-wedding-date").value || fields.date || null,
        location: "", venues: WSStarterSetup.clone(selectedStarter.venues), starterSetup: starterConfig(),
        ...(isShowcase ? { interactiveCreation: true } : { starterDeferred: true })
      });
    }
    return payload;
  }

  async function submitCreate(event) {
    event.preventDefault();
    if (state.submitting || state.created || starterLoading) return;
    if (starterFailed) return setNotice("We couldn't load your wedding page. Reload this page to try again; your answers are still here.", "bad");
    const names = $("couple-names").value.trim();
    $("couple-names").removeAttribute("aria-invalid");
    if (!names) {
      $("couple-names").setAttribute("aria-invalid", "true");
      $("couple-names").focus();
      return setNotice("Enter the couple names that should appear on the wedding site.", "bad", $("couple-names"));
    }
    if (names.length > 120) {
      $("couple-names").setAttribute("aria-invalid", "true");
      $("couple-names").focus();
      return setNotice("Please keep the names within 120 characters.", "bad", $("couple-names"));
    }
    const weddingDate = $("create-wedding-date").value;
    const parsedDate = weddingDate ? new Date(`${weddingDate}T00:00:00Z`) : null;
    if (!parsedDate || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== weddingDate) {
      $("create-wedding-date").focus();
      return setNotice("Choose the wedding date to start your site.", "bad", $("create-wedding-date"));
    }
    const fundTarget = cleanFundTarget($("fund-target").value);
    if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(fundTarget) || !(Number(fundTarget) > 0) || Number(fundTarget) > 1000000000) {
      $("fund-target").setAttribute("aria-invalid", "true");
      $("fund-target").focus();
      return setNotice("Enter a Wedding Fund goal above zero, with up to two decimal places.", "bad", $("fund-target"));
    }
    if (!window.WS.token()) return setNotice("Your sign-in has expired. Sign in again; your answers have not been sent.", "bad");
    state.submitting = true;
    renderSubmit();
    try {
    await draftCurrencyCheck;
    if (!selectedStarter && !($("include-legacy-answers")?.checked && legacyAnswers?.fields?.currency)) {
      if (!platformCurrency) draftCurrencyCheck = checkDraftCurrency();
      await draftCurrencyCheck;
    }
    if (!referralReady) {
      try { await loadReferralDisclosure(); }
      catch (error) { return setNotice(`${error.message} Your answers are still on this page.`, "bad"); }
    }
    if (!selectedStarter?.submittedPayload && !WSCurrencies.supportsAccounting(draftCurrency())) {
      $("draft-currency").focus();
      return setNotice("Choose your wedding currency before opening your private wedding preview.", "bad");
    }
    if (referralDisclosure?.intent_id && !["accept", "decline"].includes($("client-referral-decision").value)) {
      $("client-referral-decision").focus();
      return setNotice("Please review the referral details and choose whether to accept or decline.", "bad", $("client-referral-decision"));
    }
    const payload = selectedStarter?.submittedPayload
      ? WSStarterSetup.clone(selectedStarter.submittedPayload)
      : makeCreatePayload(names, $("include-legacy-answers")?.checked === true);
    if (!selectedStarter?.submittedPayload && referralDisclosure?.intent_id) payload.referral = {
      intentId: referralDisclosure.intent_id, decision: $("client-referral-decision").value,
      revision: referralDisclosure.revision, termsVersion: referralDisclosure.terms_version
    };
    if (selectedStarter && !selectedStarter.submittedPayload) {
      selectedStarter.submittedPayload = WSStarterSetup.clone(payload);
    }
    if (selectedStarter && !rememberStarter()) return;
    setNotice("Creating your wedding page…");
      const response = await WS.api("/api/weddings?action=create", {
        method: "POST", body: JSON.stringify(payload)
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (response.status === 409) {
          if (data.code === "REFERRAL_CONFLICT" && selectedStarter) {
            selectedStarter.submittedPayload = null;
            rememberStarter();
          }
          $("client-referral-decision").value = "";
          await loadReferralDisclosure();
        }
        throw new Error(data.error || `We could not create your wedding page (HTTP ${response.status}). Your answers are still here.`);
      }
      if (!data.weddingId || !data.slug) throw new Error("We couldn't create your wedding address. Your answers are still here; please try again.");
      let publicationIssue = "";
      const shouldPublishNow = payload.interactiveCreation === true || Boolean(quickStartDetails);
      if (shouldPublishNow) {
        try {
          const publishResponse = await WS.api("/api/weddings?action=publish", {
            method: "POST", body: JSON.stringify({ weddingId: data.weddingId })
          });
          const publishData = await publishResponse.json().catch(() => ({}));
          if (!publishResponse.ok || publishData.published !== true) {
            publicationIssue = publishData.error || "We couldn’t finish publishing automatically.";
          }
        } catch (error) {
          publicationIssue = error.message || "We couldn’t finish publishing automatically.";
        }
      }
      state.created = { weddingId: data.weddingId, slug: data.slug, names, weddingDate,
        published: shouldPublishNow && !publicationIssue };
      if (selectedStarter) {
        selectedStarter.completed = true;
        rememberStarter();
      }
      WSReferrals.clear();
      referralDisclosure = null;
      $("client-referral-disclosure").hidden = true;
      try {
        if (quickStartDetails) localStorage.removeItem(quickStartKey);
        if (!selectedStarter) sessionStorage.removeItem(createKey);
        if ($("include-legacy-answers")?.checked) sessionStorage.removeItem(legacyAnswersKey);
      } catch (error) { console.error("Could not clear saved create answers:", error); }
      setNotice(publicationIssue
        ? `Your page is saved. Opening the editor to finish publishing: ${publicationIssue}`
        : state.created.published
          ? "Your wedding is published. Opening your editor…"
          : "Your draft is saved. Opening your wedding editor…", publicationIssue ? "bad" : "good");
      renderCreated();
      renderSubmit();
      const shouldShowPublishPopup = state.created.published || shouldPublishNow || quickStartDetails;
      const publishPopup = shouldShowPublishPopup ? "&showPublishSuccess=1" : "";
      if (shouldShowPublishPopup) {
        try { sessionStorage.setItem(`ws-publish-success-pending:${data.weddingId}`, "1"); } catch {}
      }
      location.replace(`/wedding.html?id=${encodeURIComponent(data.weddingId)}${publishPopup}#step=couple`);
    } catch (error) {
      console.error("Create wedding failed:", error);
      setNotice(`${error.message || "We couldn't reach the server."} Please try again; your answers are still here.`, "bad");
    } finally {
      state.submitting = false;
      renderSubmit();
    }
  }

  async function loadWeddings() {
    try {
      const response = await WS.api("/api/weddings?action=list");
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not load your weddings.");
      state.weddings = data.weddings || [];
      state.weddingsError = "";
    } catch (error) {
      state.weddings = null;
      state.weddingsError = error.message || "Could not load your weddings (network error).";
    }
    renderWeddings();
  }

  $("create-form").addEventListener("submit", submitCreate);
  $("create-form").addEventListener("input", event => event.target.removeAttribute("aria-invalid"));
  $("sign-out").addEventListener("click", event => {
    event.preventDefault();
    WS.clear();
    location.replace("/signin.html");
  });
  $("account-sign-out").addEventListener("click", event => {
    event.preventDefault();
    WS.clear();
    location.replace("/signin.html");
  });
  $("account-menu-btn").addEventListener("click", event => {
    const menu = $("account-menu");
    const open = menu.hidden;
    menu.hidden = !open;
    $("account-menu-btn").setAttribute("aria-expanded", String(open));
    event.stopPropagation();
  });
  document.addEventListener("click", event => {
    if (!$("account-menu").contains(event.target) && !$("account-menu-btn").contains(event.target)) {
      $("account-menu").hidden = true;
      $("account-menu-btn").setAttribute("aria-expanded", "false");
    }
  });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      $("account-menu").hidden = true;
      $("account-menu-btn").setAttribute("aria-expanded", "false");
      $("account-menu-btn").focus();
    }
  });
  $("change-password").addEventListener("click", event => {
    event.preventDefault();
    location.href = "/account.html#password";
  });

  const role = WS.role();
  if (role) {
    $("role-display").textContent = `Role: ${role.charAt(0).toUpperCase() + role.slice(1)}`;
    if (["admin", "superadmin", "owner"].includes(role)) $("admin-dashboard").style.display = "block";
    if (role === "owner") {
      $("owner-profile").style.display = "block";
      $("owner-profile").textContent = "Platform settings";
      $("owner-profile").href = "/account.html";
    }
  }
  window.addEventListener("error", event => {
    console.error(event.error || event.message);
    setNotice("Something went wrong. Your answers are still here; please try again.", "bad");
  });
  window.addEventListener("unhandledrejection", event => {
    console.error(event.reason);
    setNotice("Something went wrong. Your answers are still here; please try again.", "bad");
  });

  if (!WS.token()) {
    const next = "/dashboard.html" + location.search + location.hash;
    WSReferrals.prepare().then(() => location.replace(next === "/dashboard.html" ? "/signin.html" : "/signin.html?next=" + encodeURIComponent(next)))
      .catch(error => { $("client-referral-dismiss").hidden = false; setNotice(error.message, "bad"); });
  } else {
    if (!quickStartDetails) prepareLegacyAnswerChoice();
    loadWeddings();
    Promise.all([initializeStarter(), loadReferralDisclosure()]).then(async () => {
      if (!quickStartDetails) return;
      await draftCurrencyCheck;
      $("draft-currency").value = quickStartDetails.currency;
      if ($("draft-currency").value !== quickStartDetails.currency) {
        setNotice("The selected " + quickStartDetails.currency + " currency is unavailable. Your details are kept; choose a supported currency to continue.", "bad");
        return;
      }
      $("draft-currency").dispatchEvent(new Event("change", { bubbles: true }));
      if (!referralDisclosure?.intent_id) submitCreate({ preventDefault() {} });
    }).catch(error => setNotice((error.message || "Could not prepare your wedding page.") + " Your wedding details are still here.", "bad"));
  }
})();

function statusLabel(wedding) {
  const past = wedding.wedding_date && String(wedding.wedding_date).slice(0, 10) < new Date().toISOString().slice(0, 10);
  if (wedding.lifecycle_admin_restricted) return "Action needed (restricted by staff)";
  if (wedding.archived_at) return "Archived";
  if (wedding.published_at) return past ? "Completed / Past" : "Published";
  if (wedding.unpublished_at) return "Unpublished";
  return past ? "Past (draft)" : "Draft";
}

