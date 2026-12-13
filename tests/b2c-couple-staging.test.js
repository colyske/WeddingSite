import test from "node:test";
import assert from "node:assert/strict";
import { runB2cWorker } from "../server/b2c.js";

const wedding = "10000000-0000-4000-8000-000000000001";
const contribution = "10000000-0000-4000-8000-000000000002";
const env = {
  WEDDINGSITE_PAYMENT_MODE: "live", DARAJA_ENVIRONMENT: "production",
  DARAJA_B2C_ENABLED: "true", DARAJA_B2C_API_VERSION: "v1",
  DARAJA_B2C_CONTRACT_VERIFIED: "true", DARAJA_B2C_CAPABILITY_CONFIRMED: "true",
  DARAJA_B2C_SHORTCODE: "123456", DARAJA_B2C_SHORTCODE_CONFIRMED: "123456",
  DARAJA_B2C_COMMAND_ID: "BusinessPayment", DARAJA_CONSUMER_KEY: "synthetic",
  DARAJA_CONSUMER_SECRET: "synthetic", DARAJA_B2C_INITIATOR_NAME: "synthetic",
  DARAJA_B2C_INITIATOR_PASSWORD: "synthetic", DARAJA_B2C_CERTIFICATE_PEM: "synthetic",
  DARAJA_B2C_CERTIFICATE_SHA256: "a".repeat(64), WEDDINGSITE_PUBLIC_ORIGIN: "https://example.test",
  DARAJA_B2C_AUTO_APPROVAL_ENABLED: "true",
  DARAJA_B2C_STAGE_WEDDING_ID: wedding, DARAJA_B2C_STAGE_CONTRIBUTION_ID: contribution
};

test("bounded stage queues only the designated contribution and never sends", async () => {
  const calls = [];
  const out = await runB2cWorker({ env, rpc: async (...args) => {
    calls.push(args);
    return { state: "staged", amountMinor: 4700, transferSent: true };
  }, fetcher: async () => assert.fail("staging must never call the provider") });
  assert.deepEqual(calls, [["stage_b2c_couple_pilot", { p_wedding: wedding, p_contribution: contribution }, undefined, true]]);
  assert.deepEqual(out, { mode: "staging", state: "staged", amountMinor: 4700, transferSent: false });
});

test("bad IDs or either closed gate never reach any work", async () => {
  for (const [patch, expected] of [
    [{ DARAJA_B2C_STAGE_WEDDING_ID: "" }, "invalid_target"],
    [{ DARAJA_B2C_STAGE_CONTRIBUTION_ID: undefined }, "invalid_target"],
    [{ DARAJA_B2C_ENABLED: "false" }, "automatic_policy_off"],
    [{ DARAJA_B2C_AUTO_APPROVAL_ENABLED: "false" }, "automatic_policy_off"]
  ]) {
    const result = await runB2cWorker({ env: { ...env, ...patch },
      rpc: async () => assert.fail("no staging or normal job should run") });
    assert.deepEqual(result, { mode: "staging", state: expected, transferSent: false });
  }
});
