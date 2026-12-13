import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright";

test("mobile fallback asks for both formats, rejects typos and records a request without sending", { timeout: 30000 }, async () => {
  const server = http.createServer(async (req, res) => {
    const path = new URL(req.url, "http://localhost").pathname;
    if (path === "/") return res.writeHead(200, { "Content-Type": "text/html" }).end("<main></main>");
    if (!["/simple-payouts.js", "/payout-recipient-number.js", "/manual-payout-setup.js"].includes(path)) return res.writeHead(404).end();
    try {
      res.writeHead(200, { "Content-Type": "text/javascript" }).end(await readFile(new URL(`..${path}`, import.meta.url)));
    } catch { res.end(); }
  });
  let browser;
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    browser = await chromium.launch({ executablePath: process.env.TEST_CHROMIUM_PATH || undefined });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
    const requests = [], destinationWrites = [];
    let destination = { state: "not_saved" };
    await page.route("**/api/**", route => {
      const action = new URL(route.request().url()).searchParams.get("action");
      if (action === "payout-destination") {
        if (route.request().method() === "POST") {
          destinationWrites.push(route.request().postDataJSON());
          destination = { state: "self_confirmed", partnerSlot: 1 };
        }
        return route.fulfill({ json: { destination, transferSent: false } });
      }
      if (action === "simple-payout-status") return route.fulfill({ json: {
        currency: "KES", available_minor: 4700, supported: true, kyc_complete: true,
        recipients: [{ slot: 1, phone: "0724000001", expected_name: "Fixture Person", recipient_hash: "a".repeat(64) }], requests: []
      } });
      if (action === "lookup-recipient") return route.fulfill({ status: 503, json: { error: "Name check unavailable", canConfirmNumber: true } });
      if (action === "simple-payout-request") {
        requests.push(route.request().postDataJSON());
        return route.fulfill({ status: 201, json: { recorded: true, needsRecipientReview: true } });
      }
      return route.abort();
    });
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.evaluate(async () => {
      const { mountCouple } = await import("/simple-payouts.js?v=4");
      await mountCouple(document.querySelector("main"), {
        weddingId: "550e8400-e29b-41d4-a716-446655440000", api: (url, opts) => fetch(url, opts), money: String, esc: String
      });
    });
    const setup = page.locator("[data-payout-destination]");
    await setup.getByRole("button", { name: "Save payout number" }).waitFor();
    await setup.locator('[name="destinationPartner"]').selectOption("1");
    await setup.locator('[name="destinationInternational"]').fill("+254724000001");
    await setup.locator('[name="destinationLocal"]').fill("0724000002");
    await setup.locator('[name="destinationConsent"]').check();
    await setup.getByRole("button", { name: "Save payout number" }).click();
    await setup.getByText("Both must match.", { exact: false }).waitFor();
    assert.equal(destinationWrites.length, 0);
    await setup.locator('[name="destinationLocal"]').fill("0724000001");
    await setup.getByRole("button", { name: "Save payout number" }).click();
    await setup.getByText("Payout number saved. No transfer was sent.").waitFor();
    assert.equal(destinationWrites.length, 1);
    assert.equal(requests.length, 0, "Saving the destination never requests a withdrawal");
    assert.equal(await page.evaluate(() => sessionStorage.length), 0, "No number is persisted in browser storage");
    const first = page.locator('[name="phoneFirst"]'), second = page.locator('[name="phoneSecond"]');
    await page.locator('[name="amount"]').fill("25");
    await page.locator('[name="partner"]').selectOption("1");
    assert.equal(await second.isVisible(), false);
    await page.evaluate(() => {
      const fallback = document.querySelector("[data-phone-fallback]");
      const scroll = fallback.scrollIntoView.bind(fallback);
      fallback.scrollIntoView = options => {
        fallback.dataset.scrollRequested = options.block;
        scroll(options);
      };
    });
    await page.getByRole("button", { name: "Check registered name with Safaricom" }).click();
    await second.waitFor();
    assert.match(await page.locator("[data-lookup-result]").innerText(), /Confirm your saved M-Pesa number in both formats/);
    assert.equal(await page.locator("[data-phone-fallback]").getAttribute("data-scroll-requested"), "center");
    assert.equal(await page.evaluate(() => document.activeElement.hasAttribute("data-phone-fallback-heading")), true);
    await first.fill("+254724000001");
    await second.fill("0724000002");
    await page.locator('[name="phoneRiskAccepted"]').check();
    await page.locator('form[data-simple-request] [name="confirmed"]').check();
    await page.getByRole("button", { name: "Request payout", exact: true }).click();
    await page.getByText("Both must match.", { exact: false }).waitFor();
    assert.equal(requests.length, 0);
    await second.fill("0724000001");
    await page.getByRole("button", { name: "Request payout", exact: true }).click();
    await page.getByText("No transfer has been sent.", { exact: false }).waitFor();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].phoneFirst, "+254724000001");
    assert.equal(requests[0].phoneSecond, "0724000001");
    assert.equal(requests[0].riskAccepted, true);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});
