import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const read = name => readFile(new URL("../" + name, import.meta.url), "utf8");
test("payment recovery never initiates another charge and keeps status accessible", async () => {
  const html = await read("guest.html");
  const check = html.slice(html.indexOf("async function checkPaymentReturn()"), html.indexOf("let paymentSuccessContext"));
  assert.match(check, /action=status/);
  assert.doesNotMatch(check, /action=create|payIntent\.submit/);
  assert.match(check, /paymentRecovery\("Your payment is still being checked/);
  assert.match(html, /id="payment-recovery-check"/);
});
test("keepsakes reuse the existing cover and keep public actions read-only", async () => {
  const js = await read("wedding-keepsake.js");
  assert.match(js, /current\.cover_image_url/);
  assert.match(js, /Celebration memories/);
  assert.doesNotMatch(js, /fetch\(|POST/);
  assert.match(await read("wedding-tabs.js"), /"keepsake"/);
});
