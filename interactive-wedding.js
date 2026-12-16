(function () {
  "use strict";
  let mounted = false;
  window.WSInteractiveWedding = {
    mount(guide, weddingId, wedding) {
      if (mounted) return;
      mounted = true;
      const $ = id => document.getElementById(id);
      if (wedding.interactive_creation !== true) {
        // Legacy weddings use the in-page editor, but still get the same private
        // payout-readiness welcome when opened from the dashboard.
        if (!location.hash || location.hash === "#step=couple") {
          const dialog = document.createElement("dialog");
          dialog.className = "interactive-dialog setup-priority-dialog";
          dialog.setAttribute("aria-labelledby", "setup-priority-title");
          dialog.innerHTML = `<header><h2 id="setup-priority-title">Finish setup &amp; private details</h2><button type="button" data-priority-close aria-label="Continue to wedding site">×</button></header>
            <aside class="review-kyc-priority">
              <span class="review-kyc-kicker">A helpful first step</span>
              <h3>Prepare your private details for payout review</h3>
              <p data-priority-state role="status" aria-live="polite">Add both partners’ private details early so payout checks are less likely to delay a future withdrawal.</p>
              <button type="button" class="review-kyc-action" data-priority-kyc>Add private details</button>
              <small>These details are private and are not needed to publish. Saving them does not itself verify identity or authorize a payout.</small>
            </aside>
            <div class="setup-priority-actions"><button type="button" class="ghost" data-priority-continue>Continue editing your wedding</button></div>`;
          document.body.append(dialog);
          const status = $("kyc-notice-status");
          const sync = () => {
            if (window.__wedding?.kyc_complete === true) {
              dialog.querySelector("[data-priority-state]").textContent = "Private details are saved. A separate review may still be needed before withdrawals.";
              dialog.querySelector("[data-priority-kyc]").textContent = "Review private details";
            }
          };
          if (status) new MutationObserver(sync).observe(status, { childList: true, characterData: true, subtree: true });
          sync();
          const close = () => dialog.close();
          dialog.querySelector("[data-priority-close]").addEventListener("click", close);
          dialog.querySelector("[data-priority-continue]").addEventListener("click", close);
          dialog.querySelector("[data-priority-kyc]").addEventListener("click", () => {
            $("wedding-workspace").open = true;
            $("kyc-section").hidden = false;
            dialog.close();
            $("kyc-section").scrollIntoView({ behavior: "smooth", block: "start" });
            $("kyc-section").querySelector("input:not([type=checkbox])")?.focus({ preventScroll: true });
          });
          dialog.showModal();
        }
        return;
      }
      document.body.dataset.interactiveEditor = "true";
      const surface = document.createElement("section");
      surface.className = "interactive-surface";
      surface.innerHTML = `<div class="interactive-toolbar">
        <p><strong>Your wedding, as you build it</strong><br><span id="interactive-state" role="status" aria-live="polite">Private preview. Guest actions and visit tracking are disabled.</span></p>
        <button type="button" data-edit-basics aria-label="Edit couple names">Names</button>
        <button type="button" data-edit-currency>Currency</button>
        <button type="button" data-finish aria-label="Finish setup, private identity details and publication review">Finish setup</button>
        <button type="button" data-open-workspace>Workspace</button>
        <button type="button" data-publish-wedding aria-label="Publish your wedding">Publish</button>
        </div><iframe title="Your private wedding preview" referrerpolicy="no-referrer"></iframe>`;
      const dialog = document.createElement("dialog");
      surface.id = "interactive-surface";
      dialog.className = "interactive-dialog";
      dialog.setAttribute("aria-labelledby", "interactive-editor-title");
      dialog.innerHTML = `<header><h2 id="interactive-editor-title">Edit your wedding</h2><div class="interactive-header-actions"><button type="button" data-cancel-editor>Cancel changes</button><button type="button" data-close-editor>Back to your site</button></div></header>
        <p data-close-warning role="alert" hidden>Save your changes or choose Cancel changes to discard them and return to your site.</p>
        <p data-editor-notice role="status" aria-live="polite" hidden></p>`;
      const edit = $("edit-section");
      edit.before(surface);
      dialog.append(edit, $("publish-section"));
      document.body.append(dialog);
      new MutationObserver(() => {
        const notice = $("notice"), mirror = dialog.querySelector("[data-editor-notice]");
        mirror.hidden = notice.hidden;
        mirror.className = notice.className;
        mirror.textContent = notice.textContent;
      }).observe($("notice"), { attributes: true, childList: true, characterData: true, subtree: true });
      const status = $("interactive-state");
      const addressStatus = document.createElement("p");
      addressStatus.id = "address-availability";
      addressStatus.className = "fine";
      addressStatus.setAttribute("role", "status");
      addressStatus.setAttribute("aria-live", "polite");
      $("slug-preview").after(addressStatus);
      $("wedding-slug").setAttribute("aria-describedby", `${$("wedding-slug").getAttribute("aria-describedby")} address-availability`);
      let addressRevision = 0, addressTimer;
      function checkAddress() {
        const revision = ++addressRevision;
        clearTimeout(addressTimer);
        const slug = $("wedding-slug").value.trim().toLowerCase();
        addressStatus.hidden = !$("couple-names").value.trim();
        if (addressStatus.hidden) { addressStatus.textContent = ""; return; }
        if (!WSSite.isSubdomainSlug(slug)) {
          addressStatus.dataset.state = "invalid";
          addressStatus.textContent = "Choose an unreserved address with 3-63 letters, numbers or hyphens, beginning and ending with a letter or number.";
          return;
        }
        addressStatus.dataset.state = "checking";
        addressStatus.textContent = "Checking address availability…";
        addressTimer = setTimeout(async () => {
          try {
            const response = await WS.api(`/api/weddings?action=address-availability&weddingId=${encodeURIComponent(weddingId)}&slug=${encodeURIComponent(slug)}`);
            const data = await response.json();
            if (revision !== addressRevision) return;
            if (!response.ok) throw new Error(data.error || "Address availability could not be checked.");
            if (!["current", "available", "taken", "reserved", "invalid"].includes(data.state) || data.slug !== slug) {
              throw new Error("The address check returned an invalid response.");
            }
            addressStatus.dataset.state = data.state;
            addressStatus.textContent = data.state === "current" ? "This is your current saved address."
              : data.state === "available" ? "Available now. Saving still checks for conflicts; this does not reserve the address."
              : data.state === "taken" ? "That address is taken. Choose a different one."
              : data.message || "Choose a valid, unreserved address.";
          } catch (error) {
            if (revision !== addressRevision) return;
            addressStatus.dataset.state = "error";
            addressStatus.textContent = `Could not check availability: ${error.message} Your address is unchanged; saving still checks it.`;
          }
        }, 350);
      }
      $("couple-names").addEventListener("input", checkAddress);
      $("wedding-slug").addEventListener("input", checkAddress);
      checkAddress();
      const pageContent = { ...(wedding.page_content || {}) };
      const wordingSeeded = new Set();
      const sectionSteps = {
        welcome: "couple", story: "couple", details: "theme", venues: "venues", prewedding: "venues",
        campaigns: "campaigns", registry: "giving", rsvp: "guests", bids: "giving", ledger: "extras",
        "sponsor-tiers": "giving", "vip-section": "giving", sponsors: "giving", "info-section": "extras", guestbook: "extras"
      };
      for (const field of WSWeddingContent.fields) {
        const group = document.createElement("label");
        group.dataset.pageSection = field.section;
        group.dataset.guideSegment = `page-wording:${field.key}`;
        group.append(document.createTextNode(`Page ${field.selector.includes("h2") ? "heading" : "wording"} (optional; clear to remove)`));
        const input = document.createElement("textarea");
        input.dataset.pageContent = field.key;
        input.maxLength = 2000;
        input.rows = 2;
        input.value = pageContent[field.key] || "";
        input.addEventListener("input", () => { pageContent[field.key] = input.value; });
        group.append(input);
        document.querySelector(`[data-guide-step="${sectionSteps[field.section]}"]`).append(group);
      }
      const review = document.createElement("label");
      review.innerHTML = '<input type="checkbox" id="creation-content-reviewed"> I have replaced sample partner and venue details, chosen our own date and time zone, and reviewed the story, programme, guest guidance and offerings. No demo activity belongs to us.';
      review.querySelector("input").checked = wedding.creation_content_reviewed === true;
      document.querySelector('[data-guide-step="review"]').append(review);
      window.WSInteractiveWedding.contentPatch = () => ({
        pageContent, creationContentReviewed: review.querySelector("input").checked
      });
      guide.saved(true);
      let dataPromise, activeEditor;
      const detailsOpenedForEditor = new Map();
      function restoreCollapsedPanels() {
        for (const [details, wasOpen] of detailsOpenedForEditor) details.open = wasOpen;
        detailsOpenedForEditor.clear();
      }
      const previewFrame = surface.querySelector("iframe");
      const previewPositionKey = `ws-editor-preview-position:${weddingId}`;
      let pendingPreviewPosition = null;
      try {
        pendingPreviewPosition = JSON.parse(sessionStorage.getItem(previewPositionKey) || "null");
        sessionStorage.removeItem(previewPositionKey);
      } catch (_) {}
      function capturePreviewPosition() {
        try {
          const view = previewFrame.contentWindow, doc = previewFrame.contentDocument;
          if (!view || !doc) return null;
          const section = [...doc.querySelectorAll("#wedding-content > section:not([hidden]):not([data-ws-tab-hidden])")]
            .find(item => { const rect = item.getBoundingClientRect(); return rect.bottom > 0 && rect.top < view.innerHeight; });
          return {
            x: view.scrollX, y: view.scrollY,
            tab: view.WSWeddingTabs?.active || "",
            sectionId: section?.id || "",
            sectionTop: section?.getBoundingClientRect().top ?? 0
          };
        } catch (_) { return null; }
      }
      function restorePreviewPosition(early = false) {
        const position = pendingPreviewPosition;
        const view = previewFrame.contentWindow, doc = previewFrame.contentDocument;
        if (!position || !view || !doc) return;
        if (doc.documentElement.dataset.previewReady !== "true") {
          if (early) view.scrollTo(position.x || 0, Math.max(0, position.y || 0));
          return;
        }
        if (position.tab) view.WSWeddingTabs?.reveal(position.tab);
        const section = position.sectionId && doc.getElementById(position.sectionId);
        const top = section
          ? view.scrollY + section.getBoundingClientRect().top - position.sectionTop
          : position.y;
        const root = doc.documentElement, priorScrollBehavior = root.style.scrollBehavior;
        root.style.scrollBehavior = "auto";
        view.scrollTo(position.x || 0, Math.max(0, top || 0));
        requestAnimationFrame(() => { root.style.scrollBehavior = priorScrollBehavior; });
        pendingPreviewPosition = null;
        try { sessionStorage.removeItem(previewPositionKey); } catch (_) {}
      }
      previewFrame.addEventListener("load", () => {
        const doc = previewFrame.contentDocument;
        if (!doc || !pendingPreviewPosition) return;
        if (doc.documentElement.dataset.previewReady === "true") restorePreviewPosition();
        else {
          restorePreviewPosition(true);
          doc.addEventListener("ws:private-preview-ready", () => restorePreviewPosition(), { once: true });
        }
      });
      function hasUnsavedChanges() {
        return guide.hasUnsavedChanges() || $("kyc-form").dataset.unsaved === "true";
      }
      function refresh() {
        dataPromise = (async () => {
          const response = await WS.api(`/api/weddings?action=preview&weddingId=${encodeURIComponent(weddingId)}`);
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || "Could not load your private preview.");
          return data;
        })();
        dataPromise.catch(error => { status.textContent = `Preview unavailable: ${error.message}`; });
        const frame = previewFrame;
        if (typeof frame.contentWindow?.WSGuestPreviewRefresh === "function") {
          pendingPreviewPosition = null;
          frame.contentWindow.WSGuestPreviewRefresh();
        } else {
          if (!pendingPreviewPosition) pendingPreviewPosition = capturePreviewPosition();
          frame.src = `/guest.html?preview=1&revision=${Date.now()}`;
        }
      }
      function open(step, section, kind) {
        restoreCollapsedPanels();
        if (!section && !kind && dialog.open && activeEditor?.step === step) {
          ({ section, kind } = activeEditor);
        }
        const tasks = {
          welcome: "names", story: "story", details: "palette", venues: "venues", prewedding: "prewedding",
          registry: "registry", "sponsor-tiers": "packages", "vip-section": "vip", sponsors: "featured",
          rsvp: "rsvp", bids: "songs", campaigns: "campaigns", "info-section": "travel", ledger: "wording", guestbook: "wording"
        };
        const task = kind || tasks[section] || ({ couple: "names", money: "currency", theme: "palette", guests: "rsvp" })[step];
        const scopes = {
          names: ["Edit names", '[data-edit-part="names"]'],
          address: ["Copy or edit wedding link", "#wedding-address"],
          story: ["Edit your story", '[data-edit-part="story"]'],
          cover: ["Edit cover photo", '[data-edit-part="cover"]'],
          date: ["Wedding date & time zone", '[data-edit-part="date"]'],
          location: ["Edit location", '[data-edit-part="location"]'],
          music: ["Background music", '[data-edit-part="music"]'],
          currency: ["Wedding currency", '[data-edit-part="currency"]'],
          receiving: ["Receiving preference", '[data-edit-part="receiving"]'],
          palette: ["Wedding colours & lookbook", '[data-edit-part="palette"]'],
          attire: ["Dress guidance", "#attire-description"],
          registry: ["Registry gifts", "#registry-block"],
          packages: ["Sponsor packages", "#tiers-block"],
          vip: ["VIP offering", "#vip-block"],
          featured: ["Featured sponsor placement", "#featured-sponsor-block"],
          songs: ["Song bidding settings", "#song-requests-block"],
          rsvp: ["Guest capacity & welcome", '[data-edit-part="rsvp"]'],
          fees: ["RSVP fees & meal options", "#rsvp-fees-fieldset"],
          travel: ["Travel & accommodation", '#travel-info, label[for="travel-info"]'],
          faq: ["Guest questions", "#faq-rows, #faq-add, #faq-label"],
          campaigns: ["Wedding fund targets & milestones", "#campaign-list, #add-campaign, #campaign-status"],
          prewedding: ["Pre-wedding activities", "#pre-events-list, #add-pre-event, #pre-events-title"],
          venues: ["Wedding-day programme", "#wedding-day-events-list, #add-venue-btn, #wedding-day-events-title"]
        };
        activeEditor = { step, section, kind };
        if (!dialog.open) dialog.showModal();
        dialog.querySelector("[data-close-warning]").hidden = true;
        const target = document.querySelector(`[data-guide-step="${step}"]`);
        guide.reveal(target);
        dialog.querySelectorAll(".editor-filter-hidden").forEach(element => element.classList.remove("editor-filter-hidden"));
        dialog.querySelectorAll("[data-page-section]").forEach(group => { group.hidden = false; });
        if (task && target) {
          dialog.dataset.task = task;
          $("interactive-editor-title").textContent = scopes[task]?.[0] || "Edit section wording";
          const selected = task === "wording"
            ? [...target.querySelectorAll("[data-page-section]")].filter(group => group.dataset.pageSection === section)
            : [...target.querySelectorAll(scopes[task][1])];
          for (const element of selected) {
            for (let parent = element.parentElement; parent && parent !== target; parent = parent.parentElement) {
              if (parent.tagName === "DETAILS" && !parent.open) {
                detailsOpenedForEditor.set(parent, false);
                parent.open = true;
              }
            }
          }
          function filter(element) {
            for (const child of element.children) {
              const direct = selected.includes(child);
              const ancestor = selected.some(item => child.contains(item));
              child.classList.toggle("editor-filter-hidden", !direct && !ancestor);
              if (!direct && ancestor) filter(child);
            }
          }
          filter(target);
        } else {
          delete dialog.dataset.task;
          $("interactive-editor-title").textContent = "Finish setup & private details";
        }
        guide.refresh();
        [...(target?.querySelectorAll("input:not([disabled]), select:not([disabled]), textarea:not([disabled])") || [])]
          .find(element => element.getClientRects().length)?.focus();
      }
      window.WSInteractiveWedding.revealField = target => {
        target = target?.querySelector("input:invalid, select:invalid, textarea:invalid") || target;
        if (!target || target.getClientRects().length) return;
        const step = target.closest("[data-guide-step]")?.dataset.guideStep;
        const product = [
          ["#registry-block", "registry"], ["#tiers-block", "packages"], ["#vip-block", "vip"],
          ["#featured-sponsor-block", "featured"], ["#song-requests-block", "songs"],
          ["#rsvp-fees-fieldset", "fees"], ["#campaign-list", "campaigns"],
          ["#pre-events-list", "prewedding"], ["#venues-list", "venues"], ["#faq-rows", "faq"]
        ].find(([selector]) => target.closest(selector));
        const kind = target.closest("[data-edit-part]")?.dataset.editPart || product?.[1] ||
          (target.id === "travel-info" ? "travel" : undefined);
        if (step && kind) open(step, undefined, kind);
      };
      window.WSInteractiveWedding.revealInvalid = () => {
        window.WSInteractiveWedding.revealField($("edit-form").querySelector("input:invalid, select:invalid, textarea:invalid"));
      };
      function dismissDialog(afterClose) {
        if (!dialog.open) { afterClose?.(); return; }
        if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
          dialog.close();
          afterClose?.();
          return;
        }
        const dust = document.createElement("span");
        dust.className = "editor-gold-dust";
        dust.setAttribute("aria-hidden", "true");
        for (let index = 0; index < 28; index++) {
          const angle = Math.PI * 2 * index / 28;
          const distance = 24 + Math.random() * 72;
          const particle = document.createElement("i");
          particle.style.setProperty("--particle-x", `${12 + Math.random() * 76}%`);
          particle.style.setProperty("--particle-y", `${10 + Math.random() * 80}%`);
          particle.style.setProperty("--particle-dx", `${Math.round(Math.cos(angle) * distance)}px`);
          particle.style.setProperty("--particle-dy", `${Math.round(Math.sin(angle) * distance - 24)}px`);
          particle.style.setProperty("--particle-size", `${2 + Math.random() * 3}px`);
          particle.style.setProperty("--particle-delay", `${Math.random() * 150}ms`);
          dust.append(particle);
        }
        dialog.append(dust);
        let finished = false, timeoutId;
        const finish = () => {
          if (finished) return;
          finished = true;
          window.clearTimeout(timeoutId);
          dialog.removeEventListener("animationend", onAnimationEnd);
          dialog.close();
          dust.remove();
          dialog.classList.remove("is-dissolving");
          afterClose?.();
        };
        const onAnimationEnd = event => { if (event.target === dialog) finish(); };
        dialog.addEventListener("animationend", onAnimationEnd);
        dialog.classList.add("is-dissolving");
        timeoutId = window.setTimeout(finish, 900);
      }
      function close() {
        if (guide.isSaving() || hasUnsavedChanges()) {
          dialog.querySelector("[data-close-warning]").hidden = false;
          return;
        }
        dismissDialog();
      }
      function cancelChanges() {
        if (guide.isSaving()) {
          dialog.querySelector("[data-close-warning]").textContent = "A save is in progress. Wait for it to finish before cancelling.";
          dialog.querySelector("[data-close-warning]").hidden = false;
          return;
        }
        if (!hasUnsavedChanges()) { dismissDialog(); return; }
        pendingPreviewPosition = capturePreviewPosition() || pendingPreviewPosition;
        try {
          if (pendingPreviewPosition) sessionStorage.setItem(previewPositionKey, JSON.stringify(pendingPreviewPosition));
        } catch (_) {}
        guide.prepareDiscard();
        delete $("kyc-form").dataset.unsaved;
        history.replaceState(history.state, "", location.pathname + location.search);
        dismissDialog(() => window.location.reload());
      }
      window.WSInteractiveGuest = {
        data: () => dataPromise,
        edit: (step, section, kind) => {
          if (["couple", "date", "money", "venues", "guests", "theme", "giving", "campaigns", "extras"].includes(step)) open(step, section, kind);
        },
        wording: defaults => {
          for (const input of dialog.querySelectorAll("[data-page-content]")) {
            const key = input.dataset.pageContent;
            if (!Object.hasOwn(pageContent, key) && Object.hasOwn(defaults, key) && !wordingSeeded.has(key)) {
              input.value = defaults[key];
              wordingSeeded.add(key);
              guide.adoptSaved(input.parentElement.dataset.guideSegment);
            }
          }
        }
      };
      dialog.querySelector("[data-close-editor]").addEventListener("click", close);
      dialog.addEventListener("close", restoreCollapsedPanels);
      dialog.querySelector("[data-cancel-editor]").addEventListener("click", cancelChanges);
      dialog.addEventListener("cancel", event => { event.preventDefault(); close(); });
      dialog.addEventListener("keydown", event => {
        if (event.key !== "Tab") return;
        const controls = [...dialog.querySelectorAll('button, input, select, textarea, a[href], [tabindex]')]
          .filter(element => !element.disabled && element.tabIndex >= 0 && element.getClientRects().length);
        const first = controls[0], last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      });
      surface.querySelector("[data-edit-basics]").addEventListener("click", () => open("couple"));
      surface.querySelector("[data-edit-currency]").addEventListener("click", () => open("money"));
      const publishAction = surface.querySelector("[data-publish-wedding]");
      function syncPublishAction() {
        const current = window.__wedding || wedding || {};
        publishAction.hidden = !!current.published_at || !!current.archived_at ||
          !!current.lifecycle_admin_restricted || ["open", "submitted", "returned"].includes(current.moderation?.status);
      }
      syncPublishAction();
      publishAction.addEventListener("click", () => {
        if (publishAction.hidden) return;
        document.body.dataset.finishing = "true";
        const workspace = $("wedding-workspace");
        if (workspace) workspace.open = true;
        open("review");
        requestAnimationFrame(() => $("publish-btn")?.click());
      });
      surface.querySelector("[data-open-workspace]").addEventListener("click", () => {
        document.body.dataset.finishing = "true";
        const workspace = $("wedding-workspace");
        if (workspace) workspace.open = true;
        dismissDialog(() => $("workspace-overview")?.scrollIntoView({ block: "start" }));
      });
      surface.querySelector("[data-finish]").addEventListener("click", () => {
        document.body.dataset.finishing = "true";
        const workspace = $("wedding-workspace");
        if (workspace) workspace.open = true;
        open("review");
      });
      document.addEventListener("ws:wedding-saved", () => {
        status.textContent = "Saved. Your private preview reflects your saved wedding.";
        syncPublishAction();
        refresh();
        if (!hasUnsavedChanges()) dismissDialog();
      });
      function liveInput(event) {
        status.textContent = "Unsaved changes. Save in the section editor to update your site.";
        if (!pendingPreviewPosition) pendingPreviewPosition = capturePreviewPosition();
        const frame = previewFrame;
        if (dialog.querySelector('[data-guide-step="theme"]:not([hidden])')) {
          if (event.target.closest("#color-inputs")) $("apply-colors-btn").click();
          const palette = JSON.parse($("palette-preview").dataset.palette || "[]");
          frame.contentWindow.WSTheme?.apply(palette);
        }
        const document = frame.contentDocument;
        if (event.target.dataset.pageContent && document) WSWeddingContent.apply(document, pageContent);
        if (document?.getElementById("couple-names") && event.target.id === "couple-names") {
          document.getElementById("couple-names").textContent = event.target.value || "Wedding";
        }
        if (document?.getElementById("welcome-story") && event.target.id === "welcome-story") {
          document.getElementById("welcome-story").textContent = event.target.value;
        }
      }
      $("edit-form").addEventListener("input", liveInput);
      $("edit-form").addEventListener("change", liveInput);
      // Private identity fields stay in the authenticated parent, never in the frame bundle.
      $("kyc-form").addEventListener("input", () => { $("kyc-form").dataset.unsaved = "true"; });
      document.addEventListener("ws:kyc-saved", () => { delete $("kyc-form").dataset.unsaved; });
      window.addEventListener("beforeunload", event => {
        if ($("kyc-form").dataset.unsaved) { event.preventDefault(); event.returnValue = ""; }
      });
      function fromLocation() {
        const step = [...$("edit-form").querySelectorAll("[data-guide-step]")]
          .find(section => location.hash === `#step=${section.dataset.guideStep}`);
        if (step) {
          if (["review", "publication", "team"].includes(step.dataset.guideStep)) document.body.dataset.finishing = "true";
          open(step.dataset.guideStep);
          return;
        }
        const target = document.getElementById(location.hash.slice(1));
        if (target?.closest("#edit-form")) open(target.closest("[data-guide-step]")?.dataset.guideStep || "review");
        else if (target?.closest("#wedding-workspace") && !guide.dirty()) {
          document.body.dataset.finishing = "true";
          $("wedding-workspace").open = true;
          dismissDialog(() => target.scrollIntoView());
        }
      }
      window.addEventListener("hashchange", fromLocation);
      for (const id of ["feature-giving", "feature-sponsors", "feature-featured-sponsors", "feature-song-requests", "feature-vip-seating"]) {
        $(id).checked = true;
        $(id).disabled = true;
      }
      refresh();
      if (!wedding.couple_names?.trim()) {
        open("couple");
      } else if (!location.hash || location.hash === "#step=couple") {
        // Dashboard Edit wedding opens the private setup panel first; couples can
        // continue editing immediately and publishing remains independent of KYC.
        document.body.dataset.finishing = "true";
        open("review");
      } else {
        fromLocation();
      }
      const kycPriority = $("review-kyc-priority");
      const kycStatus = $("kyc-notice-status");
      const syncKycPriority = () => {
        if (!kycPriority || !kycStatus) return;
        const complete = window.__wedding?.kyc_complete === true;
        $("review-kyc-state").textContent = complete
          ? "Private details are saved. A separate review may still be needed before withdrawals."
          : kycStatus.textContent.startsWith("Unavailable")
            ? "Could not check the saved details. Refresh before adding sensitive information."
            : "Add both partners’ private details early so payout checks are less likely to delay a future withdrawal.";
        $("review-open-kyc").textContent = complete ? "Review private details" : "Add private details";
      };
      if (kycStatus) new MutationObserver(syncKycPriority).observe(kycStatus, { childList: true, characterData: true, subtree: true });
      syncKycPriority();
      $("review-open-kyc")?.addEventListener("click", () => {
        if (guide.isSaving() || hasUnsavedChanges()) {
          dialog.querySelector("[data-close-warning]").textContent = "Save or cancel your current edits before opening private details.";
          dialog.querySelector("[data-close-warning]").hidden = false;
          return;
        }
        const workspace = $("wedding-workspace");
        if (workspace) workspace.open = true;
        $("kyc-section").hidden = false;
        dismissDialog(() => {
          $("kyc-section").scrollIntoView({ behavior: "smooth", block: "start" });
          $("kyc-section").querySelector("input:not([type=checkbox])")?.focus({ preventScroll: true });
        });
      });
    }
  };
})();
