import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { chromium } from "playwright";
import guest from "../api/guest.js";
import checkout from "../api/checkout.js";
import { showcaseFundraising } from "../server/showcase.js";

test("showcase is complete, read-only and compact at 320/375/768/1280px", async () => {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    req.query = Object.fromEntries(url.searchParams);
    req.body = {};
    res.status = code => { res.statusCode = code; return res; };
    try {
      if (url.pathname === "/api/guest") return await guest(req, res);
      if (url.pathname === "/api/checkout") return await checkout(req, res);
      const path = url.pathname === "/" ? "/index.html" : url.pathname;
      const data = await readFile(new URL(`..${path}`, import.meta.url));
      res.writeHead(200, { "Content-Type": ({ ".html": "text/html", ".js": "text/javascript", ".css": "text/css" })[extname(path)] || "application/octet-stream" }).end(data);
    } catch { res.writeHead(404).end(); }
  });
  let browser;
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    try { browser = await chromium.launch({ channel: "msedge" }); } catch { browser = await chromium.launch(); }
    const page = await browser.newPage();
    await page.route("https://**", route => route.fulfill({ body: "" }));
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", req => assert.equal(req.method(), "GET", "Showcase review never submits payments, emails or forms"));
    const base = `http://127.0.0.1:${server.address().port}`;
    const clientRef = "a".repeat(32);
    await page.goto(`${base}/guest.html?slug=showcase-wedding&client_ref=${clientRef}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => document.querySelector("#leaderboard-body tr") && window.WSWeddingTabs);
    await page.evaluate(() => WSWeddingTabs.reveal("bids"));
    await page.locator("#leaderboard-body tr").first().waitFor();
    await page.evaluate(() => WSWeddingTabs.reveal("ledger"));
    await page.locator("#ledger-body tr").first().waitFor();
    await page.evaluate(() => WSWeddingTabs.reveal("rsvp"));
    await page.locator(".field-row").first().waitFor();
    await page.evaluate(() => WSWeddingTabs.reveal("guestbook"));
    await page.locator("#guestbook").waitFor();
    assert.equal(await page.locator("#prewedding-display > *").count(), 4);
    assert.match(await page.locator("#prewedding-display-pagination").innerText(), /1–4 of 5/);
    assert.equal(await page.locator("#sponsor-enquiry-link").count(), 0);
    assert.equal(await page.locator(".sponsor-ad .sponsor-socials a").count(), 2);
    assert.match(await page.locator(".sponsor-ad").first().innerText(), /studio@example\.com/);
    assert.equal(await page.locator("#campaigns-display [data-preset], #leaderboard-body [data-amount]").count(), 0);
    assert.equal(await page.locator("#song-request-presets").count(), 0);
    assert.equal(await page.locator("#demo-contribution-amount").count(), 0, "the public wedding site has no organizer demo controls");
    assert.equal(await page.locator("#venues-display > *").count(), 2);
    const markers = await page.locator("#venues .sched-row, #prewedding .sched-row").evaluateAll(rows => rows.map(row => {
      const style = getComputedStyle(row, "::before");
      return { radius: style.borderRadius, border: style.borderWidth, transform: style.transform, content: style.content };
    }));
    assert.ok(markers.every(m => m.radius === "0px" && m.border === "0px" && m.transform !== "none" && m.content === '""'),
      "venue markers are decorative filled diamonds, never O-like hollow circles or text");
    assert.match(await page.locator("#ledger-body").innerText(), /Song bid[\s\S]*42,000[\s\S]*The wedding party/);
    assert.doesNotMatch(await page.locator("#ledger-body").innerText(), /NaN|\$/);
    assert.ok(await page.locator(".showcase-banner").isVisible());
    assert.equal(await page.locator(".showcase-banner").innerText(), "Demo");
    assert.equal(await page.locator("#qrcode").innerText(), "Not valid for entry");
    assert.equal(await page.locator("#qrcode :is(img, canvas, svg)").count(), 0, "demo pass never carries a scannable credential");
    assert.doesNotMatch(await page.locator("#ecard").innerText(), /illustrat|scannable|sample pass|QR credential/i);
    assert.doesNotMatch(await page.locator("#welcome-story").innerText(), /sample|fictional/i);
    assert.match(await page.locator("#welcome-story").innerText(), /borrowed watering can/);
    assert.equal(await page.locator("#wedding-content section.card").count(), await page.locator("section.card").count(),
      "every content band belongs to the main landmark");
    for (const id of ["welcome", "story", "details", "venues", "prewedding", "campaigns", "registry", "rsvp",
      "bids", "ledger", "sponsor-tiers", "vip-section", "sponsors", "seating", "share-section", "info-section", "guestbook", "ecard"]) {
      assert.equal(await page.locator(`#${id} > .celebration-art svg`).count(), 1, `${id} has a single bespoke illustration`);
    }
    assert.equal(await page.locator("#campaigns [role=progressbar]").getAttribute("aria-valuenow"), "82");
    assert.match(await page.locator("#campaigns [role=progressbar]").getAttribute("aria-valuetext"), /1,148,000.*1,400,000.*252,000.*Illustrative/);
    assert.equal(await page.locator(".fund-legend li").count(), 6);
    assert.equal(await page.locator(".fund-bar [data-source]").count(), 6);
    assert.equal(await page.locator(".celebration-fund svg").count(), 0, "fallback ships no unused cake geometry");
    const segments = await page.locator(".fund-bar [data-source]").evaluateAll(items =>
      items.map(item => ({ key: item.dataset.source, width: parseFloat(item.getAttribute("style").match(/width:([^%]+)%/)[1]), color: item.style.backgroundColor })));
    assert.ok(Math.abs(segments.reduce((sum, item) => sum + item.width, 0) - 100) < 1e-10);
    assert.equal(segments.at(-1).key, "remaining");
    assert.equal(segments.at(-1).width, 18);
    assert.equal(await page.locator(".camp-ms li.done").count(), 1);
    assert.match(await page.locator(".fund-legend").innerText(), /Remaining[\s\S]*252,000[\s\S]*18.0%/);
    assert.equal(await page.locator(".fund-legend .fund-share").evaluateAll(items =>
      items.reduce((sum, item) => sum + Math.round(parseFloat(item.textContent) * 10), 0)), 1000);
    for (const campaign of showcaseFundraising.campaigns) {
      const card = page.locator(`[data-campaign="${campaign.id}"]`);
      const primary = card.locator(".camp-give button");
      assert.equal(await primary.count(), 1);
      assert.equal(await primary.getAttribute("data-ref"), campaign.id);
      assert.equal(await primary.getAttribute("data-milestone"), null);
      assert.equal(await primary.textContent(), "Choose an amount to contribute");
      assert.ok(await primary.evaluate(button => !!(button.closest(".camp-give").compareDocumentPosition(button.closest(".campaign").querySelector(".camp-ms")) & Node.DOCUMENT_POSITION_FOLLOWING)),
        "parent contribution action precedes nested milestones");
      for (const milestone of campaign.milestones) {
        const action = card.locator(`[data-milestone="${milestone.id}"]`);
        assert.equal(await action.count(), 1);
        assert.equal(await action.getAttribute("data-ref"), campaign.id);
        assert.equal(await action.textContent(), `Contribute to ${milestone.name}`);
      }
    }
    assert.equal(await page.locator("#registry [role=progressbar]").getAttribute("aria-valuenow"), "82");
    assert.match(await page.locator("#registry [role=progressbar]").getAttribute("aria-valuetext"), /205,000.*250,000.*illustrative/);
    const onboarding = new URL(await page.locator(".showcase-create").getAttribute("href"), base);
    assert.equal(onboarding.pathname, "/signin.html");
    assert.equal(onboarding.searchParams.get("mode"), "register");
    assert.equal(onboarding.searchParams.get("next"),
      `/dashboard.html?style=ladyandgent&client_ref=${clientRef}#step=couple`);
    assert.equal(await page.locator(".showcase-create strong").innerText(), "Create yours");
    assert.equal(await page.locator(".showcase-create small").innerText(), "It’s simple & free!");
    assert.equal(await page.locator(".showcase-create small").evaluate(el => getComputedStyle(el).color), "rgb(224, 190, 123)");
    assert.match(await page.locator(".showcase-create").getAttribute("aria-description"), /eligibility.*before publishing/);
    assert.equal(await page.locator("#prewedding > h2").innerText(), "Pre-wedding activities");
    await page.locator("#reuse-wedding-style a").waitFor();
    assert.equal(new URL(await page.locator("#reuse-wedding-style a").getAttribute("href"), base).searchParams.get("next"),
      `/dashboard.html?style=ladyandgent&client_ref=${clientRef}#step=couple`);
    const footerSignup = new URL(await page.locator(".showcase-create").getAttribute("href"), base);
    assert.equal(new URL(footerSignup.searchParams.get("next"), base).searchParams.get("client_ref"), clientRef);
    assert.ok(await page.locator("#pay-submit").isDisabled());
    // Legacy visual checks measure all sections together after navigation is verified.
    await page.addStyleTag({ content: "body.guest-page [data-ws-tab-hidden] { display: revert !important; } body.guest-page .wedding-give-hub[data-ws-tab-hidden] { display: none !important; }" });
    const contrast = await page.evaluate(() => {
      function luminance(rgb) {
        return rgb.map(v => { const s = v / 255; return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4; })
          .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
      }
      function ratio(selector, background) {
        const foreground = getComputedStyle(document.querySelector(selector)).color.match(/\d+/g).slice(0, 3).map(Number);
        const [hi, lo] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
        return (hi + .05) / (lo + .05);
      }
      return {
        time: ratio("#prewedding .sched-time", [252, 251, 248]),
        text: ratio("#prewedding .sched-body p", [252, 251, 248]),
        date: ratio("#prewedding .sched-date", [252, 251, 248]),
        advert: ratio(".sponsor-sample .fine", [73, 104, 79])
      };
    });
    for (const [label, value] of Object.entries(contrast)) assert.ok(value >= 4.5, `${label} contrast ${value}`);
    for (const width of [320, 375, 768, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      for (const palette of [["#ffffff", "#ffff00"], ["#000000", "#000066"], ["#f3c9c5", "#ff00ff"]]) {
        const ratios = await page.evaluate(([green, gold]) => {
          document.body.style.setProperty("--green", green);
          document.body.style.setProperty("--gold", gold);
          const section = document.querySelector("#prewedding");
          const rgb = value => value.match(/[\d.]+/g).slice(0, 3).map(Number);
          const luminance = values => values.map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
            .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
          const background = luminance(rgb(getComputedStyle(section).backgroundColor));
          return [...section.querySelectorAll(".sched-time, .sched-time small, .sched-date, .sched-body h3, .sched-body p, .sched-body a")]
            .map(el => {
              const style = getComputedStyle(el);
              const foreground = luminance(rgb(style.color));
              return { text: el.textContent, ratio: (Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05), opacity: style.opacity };
            });
        }, palette);
        assert.ok(ratios.length >= 25, "all five activity cards are measured");
        for (const item of ratios) assert.ok(item.ratio >= 4.5 && item.opacity === "1", `${width}px ${item.text}: ${item.ratio}`);
      }
      await page.evaluate(() => { document.body.style.removeProperty("--green"); document.body.style.removeProperty("--gold"); });
      const metrics = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        palette: [...document.querySelectorAll("#palette-preview > *")].map(el => el.getBoundingClientRect().top),
        paletteCaptionsFit: [...document.querySelectorAll("#palette-preview figure")].every(figure => {
          const caption = figure.querySelector("figcaption");
          return caption.getBoundingClientRect().width <= figure.getBoundingClientRect().width &&
            caption.scrollWidth <= caption.clientWidth;
        }),
        field: [...document.querySelectorAll("#rsvp-form .field-row")].map(row => {
          const [label, input] = row.children; return label.getBoundingClientRect().right <= input.getBoundingClientRect().left;
        }),
        songFields: [...document.querySelectorAll(".song-request-fields > label")].map(row => {
          const caption = row.firstElementChild, input = row.querySelector("input");
          return caption.getBoundingClientRect().right <= input.getBoundingClientRect().left &&
            input.getBoundingClientRect().right <= row.getBoundingClientRect().right + 1;
        }),
        songCells: [...document.querySelectorAll("#leaderboard-body tr:first-child :is(.lb-song, .lb-artist, .lb-total)")]
          .map(cell => Math.round(cell.getBoundingClientRect().top)),
        surfaces: ["details", "story", "rsvp", "bids"].map(id => getComputedStyle(document.getElementById(id)).backgroundColor)
      }));
      assert.ok(metrics.scroll <= width, JSON.stringify({ width, ...metrics }));
      assert.equal(metrics.palette.length, 4);
      assert.equal(new Set(metrics.palette.map(Math.round)).size, 1, "all four swatches align in one row");
      assert.ok(metrics.paletteCaptionsFit, "palette captions cannot overlap neighbouring colours");
      assert.ok(metrics.field.every(Boolean), "labels beside fields");
      assert.equal(metrics.songFields.length, 3);
      assert.ok(metrics.songFields.every(Boolean), "song request labels remain beside their inputs");
      if (width > 640) assert.equal(new Set(metrics.songCells).size, 1, "desktop song title, artist and paid total align");
      else {
        assert.ok(metrics.songCells[1] > metrics.songCells[0], "mobile artist has its own readable line");
        assert.ok(metrics.songCells[2] >= metrics.songCells[1], "mobile total follows artist");
      }
      assert.ok(new Set(metrics.surfaces).size >= 3, "sections are visually differentiated");
      assert.ok(await page.locator(".fund-legend li").evaluateAll(rows => rows.every(row => {
        const cells = [...row.children].map(cell => cell.getBoundingClientRect());
        return cells.every((cell, i) => !i || cell.top >= cells[i - 1].bottom - 1 || cell.left >= cells[i - 1].right - 1) &&
          row.scrollWidth <= row.clientWidth;
      })), "source labels, amounts and percentages never overlap, including mobile");
      assert.ok(await page.locator(".fund-legend strong").evaluateAll(items => items.every(el => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const lines = [...range.getClientRects()];
        return new Set(lines.map(rect => Math.round(rect.top))).size === 1;
      })), "monetary values retain every digit on one line, including320px Remaining");
      assert.ok(await page.locator(".fund-heading .giving-percent").evaluate(el => {
        const bounds = el.getBoundingClientRect(), card = el.closest(".campaign").getBoundingClientRect();
        return bounds.left >= card.left && bounds.right <= card.right && el.scrollWidth <= el.clientWidth;
      }), "the literal percentage and goal caption fit entirely inside the card");
      assert.doesNotMatch(await page.locator(".fund-note").innerText(), /sample|illustrative|demo/i);
      assert.ok(await page.locator(".fund-bar").evaluate(bar => {
        const style = getComputedStyle(bar);
        const trackWidth = bar.getBoundingClientRect().width - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth);
        return [...bar.children].every(segment => Math.abs(segment.getBoundingClientRect().width -
          trackWidth * parseFloat(segment.style.width) / 100) < .1);
      }),
      "decorative frame/highlight preserves exact segment widths, including small sources");
      if (width <= 768) {
        assert.ok(await page.locator(".sticky-nav").evaluate(nav => nav.getBoundingClientRect().height <= 90), "compact closed mobile header");
        await page.locator('.wedding-tabs [data-wedding-tab="wedding-music"]').click();
        assert.equal(await page.evaluate(() => WSWeddingTabs.active), "wedding-music");
        await page.waitForTimeout(700);
        const positions = await page.evaluate(() => ({
          tabs: document.querySelector(".wedding-tabs").getBoundingClientRect().top,
          header: document.querySelector(".sticky-nav").getBoundingClientRect().bottom
        }));
        assert.ok(Math.abs(positions.tabs - positions.header) < 3, "tabs stick beneath the header");
        assert.equal(await page.locator("#wedding-nav-toggle").isHidden(), true);
      }
      if (process.env.WEDDING_SCREENSHOTS) {
        await page.screenshot({ path: join(process.env.WEDDING_SCREENSHOTS, `showcase-${width}.png`), fullPage: true });
        await page.setViewportSize({ width, height: 2600 });
        await page.locator(".campaign").scrollIntoViewIfNeeded();
        await page.locator(".campaign").screenshot({ path: join(process.env.WEDDING_SCREENSHOTS, `fund-bar-${width}.png`) });
        await page.setViewportSize({ width, height: 800 });
      }
    }
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const width of [320, 375]) {
      await page.setViewportSize({ width, height: 2600 });
      await page.evaluate(() => {
        const zero = { currency: "KES", goal_minor: 50000000, raised_minor: 0, remaining_minor: 50000000,
          sources: ["gifts", "songs", "registry", "sponsors", "vip"].map(key => ({ key, amount_minor: 0 })) };
        document.querySelector(".celebration-fund").outerHTML = WSCelebrationFund.render(zero, "KES", WS.money);
      });
      assert.ok(await page.locator(".fund-legend li").evaluateAll(rows => rows.every(row => {
        const amount = row.querySelector("strong"), percent = row.querySelector(".fund-share");
        const a = amount.getBoundingClientRect(), p = percent.getBoundingClientRect();
        return p.left - a.right >= 6 && getComputedStyle(amount).textAlign === "right" &&
          getComputedStyle(percent).textAlign === "right" && row.scrollWidth <= row.clientWidth;
      })), "zero-source money and percentage retain a visible grid gap at320/375");
      if (process.env.WEDDING_SCREENSHOTS) await page.locator(".campaign").screenshot({
        path: join(process.env.WEDDING_SCREENSHOTS, `fund-bar-zero-${width}.png`)
      });
    }
    for (const width of [320, 375, 1280]) {
      await page.setViewportSize({ width, height: 2600 });
      for (const goal of [50000000, 40000000]) {
        await page.evaluate(goal => {
          const progress = { currency: "KES", goal_minor: goal, raised_minor: 50000000, remaining_minor: 0,
            sources: ["gifts", "songs", "registry", "sponsors", "vip"].map((key, i) =>
              ({ key, amount_minor: [20000000, 5000000, 15000000, 5000000, 5000000][i] })) };
          document.querySelector(".celebration-fund").outerHTML = WSCelebrationFund.render(progress, "KES", WS.money);
          document.querySelectorAll(".camp-ms li").forEach((li, i) => {
            const reached = 20000000 >= [15000000, 30000000][i];
            li.classList.toggle("done", reached);
            li.querySelector("[aria-hidden]").textContent = reached ? "\u2611" : "\u2610";
            li.querySelector(".sr-only").textContent = reached ? " (reached)" : " (not yet reached)";
          });
        }, goal);
        assert.equal(await page.locator(".fund-bar").getAttribute("aria-valuenow"), "100");
        assert.match(await page.locator(".fund-bar").getAttribute("aria-valuetext"), goal === 40000000 ? /125%/ : /100%/);
        assert.equal(await page.locator('.fund-bar [data-source="remaining"]').count(), 0);
        assert.deepEqual(await page.locator(".fund-bar > span").evaluateAll(items => items.map(item => parseFloat(item.style.width))), [40, 10, 30, 10, 10]);
        assert.equal(await page.locator(".fund-bar").evaluate(el => getComputedStyle(el, "::after").animationName), "none");
        if (process.env.WEDDING_SCREENSHOTS) await page.locator(".campaign").screenshot({
          path: join(process.env.WEDDING_SCREENSHOTS, `fund-bar-${goal === 40000000 ? "over" : "full"}-${width}.png`)
        });
      }
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator(".wedding-skip").focus();
    await page.keyboard.press("Enter");
    assert.equal(await page.evaluate(() => document.activeElement.id), "wedding-content", "skip link transfers keyboard focus to main");
    assert.equal(await page.locator(".hero .celebration-art").evaluate(el => getComputedStyle(el).animationName), "none");
    assert.equal(await page.locator(".fund-bar").evaluate(el => getComputedStyle(el).animationName), "none");
    await page.locator("#rsvp-form").scrollIntoViewIfNeeded();
    await page.waitForTimeout(100);
    assert.ok(await page.locator(".showcase-create").isHidden(), "floating CTA never obscures the form");
    await page.locator(".ws-promo").scrollIntoViewIfNeeded();
    await page.waitForTimeout(100);
    assert.ok(await page.locator(".showcase-create").isHidden(), "floating CTA never obscures the footer");
    assert.deepEqual(errors, []);
    // Exercise local input validation without enabling or submitting sample actions.
    const message = await page.locator("#song-request-title").evaluate(el => {
      el.disabled = false;
      el.value = "call +254700000001";
      el.dispatchEvent(new Event("input", { bubbles: true }));
      return el.validationMessage;
    });
    assert.match(message, /designated contact fields/);
  } finally {
    await browser?.close();
    server.close();
  }
});

test("showcase facilitator referral reaches signup, style reuse and footer links", async () => {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    req.query = Object.fromEntries(url.searchParams);
    req.body = {};
    res.status = code => { res.statusCode = code; return res; };
    try {
      if (url.pathname === "/api/guest") return await guest(req, res);
      if (url.pathname === "/api/checkout") return await checkout(req, res);
      const path = url.pathname === "/" ? "/index.html" : url.pathname;
      const data = await readFile(new URL(`..${path}`, import.meta.url));
      res.writeHead(200, { "Content-Type": ({ ".html": "text/html", ".js": "text/javascript", ".css": "text/css" })[extname(path)] || "application/octet-stream" }).end(data);
    } catch { res.writeHead(404).end(); }
  });
  let browser;
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    try { browser = await chromium.launch({ channel: "msedge" }); } catch { browser = await chromium.launch(); }
    const page = await browser.newPage();
    await page.route("https://**", route => route.fulfill({ body: "" }));
    const base = `http://127.0.0.1:${server.address().port}`;
    const clientRef = "a".repeat(32);
    await page.goto(`${base}/guest.html?slug=showcase-wedding&client_ref=${clientRef}`, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => window.WSWeddingTabs && document.querySelector("#leaderboard-body tr"));
    const onboarding = new URL(await page.locator(".showcase-create").getAttribute("href"), base);
    assert.equal(onboarding.searchParams.get("mode"), "register");
    assert.equal(onboarding.searchParams.get("next"),
      `/dashboard.html?style=ladyandgent&client_ref=${clientRef}#step=couple`);
    await page.locator("#reuse-wedding-style a").waitFor();
    assert.equal(new URL(await page.locator("#reuse-wedding-style a").getAttribute("href"), base).searchParams.get("next"),
      `/dashboard.html?style=ladyandgent&client_ref=${clientRef}#step=couple`);
    const footerSignup = new URL(await page.locator(".showcase-create").getAttribute("href"), base);
    assert.equal(new URL(footerSignup.searchParams.get("next"), base).searchParams.get("client_ref"), clientRef);

    const invalidCode = "not-a-valid-code";
    await page.goto(`${base}/guest.html?slug=showcase-wedding&client_ref=${invalidCode}`, { waitUntil: "domcontentloaded" });
    const invalidOnboarding = new URL(await page.locator(".showcase-create").getAttribute("href"), base);
    assert.equal(new URL(invalidOnboarding.searchParams.get("next"), base).searchParams.get("client_ref"), invalidCode);
    await page.locator("#reuse-wedding-style a").waitFor();
    assert.equal(new URL(new URL(await page.locator("#reuse-wedding-style a").getAttribute("href"), base).searchParams.get("next"), base).searchParams.get("client_ref"), invalidCode);
    const invalidFooterSignup = new URL(await page.locator(".showcase-create").getAttribute("href"), base);
    assert.equal(new URL(invalidFooterSignup.searchParams.get("next"), base).searchParams.get("client_ref"), invalidCode);
  } finally {
    await browser?.close();
    server.close();
  }
});
