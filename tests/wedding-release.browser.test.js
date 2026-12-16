import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
const file = path => fileURLToPath(new URL("../" + path, import.meta.url));

test("mobile keepsakes and private financial activity remain usable", { timeout: 60000 }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 800 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("https://example.test/**", route => route.fulfill({ contentType: "text/html", body:
      '<main><section id="workspace-overview"></section><section id="keepsake" hidden><div id="keepsake-card"><p id="keepsake-stage"></p><strong id="keepsake-names"></strong><p id="keepsake-date"></p></div><button id="keepsake-preview" hidden>Preview</button><button id="keepsake-print">Print</button><dialog id="keepsake-photo-dialog"><img id="keepsake-photo"><button>Close</button></dialog></section></main>' }));
    await page.route("https://photo.example.test/**", route => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="green"/></svg>' }));
    await page.goto("https://example.test/wedding.html?id=550e8400-e29b-41d4-a716-446655440000");
    await page.evaluate(() => {
      window.calls = [];
      window.WS = {
        money: n => "KES " + n,
        api: async url => {
          calls.push(url);
          const query = new URL(url, location.origin).searchParams;
          const page = Number(query.get("page"));
          return { ok: true, json: async () => ({ hasMore: page === 0, entries: [
            { id: "abc", stream_name: "<gift>", paid_amount_minor: 100, amount_minor: 100, currency: "KES", status: "sent", payment_status: "paid", created_at: "2026-12-01", requested_at: "2026-12-01" }
          ] }) };
        }
      };
    });
    await page.addStyleTag({ path: file("wedding-workspace.css") });
    await page.addScriptTag({ path: file("wedding-financial-activity.js") });
    await page.addScriptTag({ path: file("wedding-keepsake.js") });
    await page.locator('[data-status]').filter({ hasText: "Showing 1 records" }).waitFor();
    assert.equal(await page.locator("[data-rows] td").first().textContent(), "<gift>");
    await page.locator("[data-next]").click();
    await page.locator("[data-page]").filter({ hasText: "Page 2" }).waitFor();
    await page.locator('[data-kind="payouts"]').click();
    await page.locator("[data-page]").filter({ hasText: "Page 1" }).waitFor();
    assert.match(await page.evaluate(() => calls.at(-1)), /kind=payouts/);
    await page.evaluate(() => document.dispatchEvent(new CustomEvent("ws:wedding", { detail: {
      couple_names: "Amina & David", wedding_date: "2026-01-01", time_zone: "Africa/Nairobi", cover_image_url: "https://photo.example.test/cover.svg"
    } })));
    assert.equal(await page.locator("#keepsake-names").textContent(), "Amina & David");
    await page.locator("#keepsake-preview").click();
    assert.ok(await page.locator("#keepsake-photo-dialog").evaluate(el => el.open));
    await page.locator("#keepsake-photo-dialog button").click();
    assert.equal(await page.locator("#keepsake-photo-dialog").evaluate(el => el.open), false);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});
