import test from "node:test";
import assert from "node:assert/strict";
import { runFacilitatorB2c, settleFacilitatorB2c } from "../server/facilitator-b2c-runner.js";

const key = n => `10000000-0000-4000-8000-00000000000${n}`;
const env = {
  WEDDINGSITE_PAYMENT_MODE: "live", DARAJA_ENVIRONMENT: "production",
  DARAJA_B2C_ENABLED: "true", DARAJA_B2C_AUTO_APPROVAL_ENABLED: "true", DARAJA_FACILITATOR_B2C_ENABLED: "true",
  DARAJA_SHORTCODE: "123456", DARAJA_CONSUMER_KEY: "synthetic", DARAJA_CONSUMER_SECRET: "synthetic",
  DARAJA_B2C_SECURITY_CREDENTIAL: "a".repeat(128), WEDDINGSITE_PUBLIC_ORIGIN: "https://example.test"
};
const snapshot = {
  contributionId: key(1), facilitatorId: key(2), recipientRevision: key(3), platformCommissionAccountId: key(4),
  destination: "254724000001", currency: "KES", balanceOwner: "platform_commission", activeClaim: false,
  recipientVerified: true, consentCurrent: true, recipientRevisionCurrent: true, custodyVerified: true,
  settlementVerified: true, disputeOrRefundHold: false, availableMinor: "100", disbursableMinor: "1000",
  feeMinor: "0", perPayoutLimitMinor: "500", dailyRemainingMinor: "500"
};
const newRunner = ({ ambiguous = false, state = snapshot } = {}) => {
  const calls = [], outcomes = [];
  let claimed = false;
  const store = {
    async inspect() { return state; },
    async claimExact(args) {
      assert.match(args.capabilityHash, /^[0-9a-f]{64}$/);
      if (claimed) return { acquired: false };
      claimed = true;
      return { ...args, acquired: true, id: key(5), command: "BusinessPayment", shortcode: "123456" };
    },
    async recordAcceptance(args) { outcomes.push(["accepted", args]); },
    async recordUncertain(args) { outcomes.push(["uncertain", args]); }
  };
  const fetcher = async (input, options = {}) => {
    const url = new URL(input);
    calls.push(url.pathname);
    if (url.pathname === "/oauth/v1/generate") return Response.json({ access_token: "synthetic" });
    assert.equal(claimed, true, "provider never receives a payment before a durable claim");
    const body = JSON.parse(options.body);
    assert.equal(body.Amount, 1);
    assert.equal(body.PartyB, snapshot.destination);
    assert.equal(new URL(body.ResultURL).searchParams.get("action"), "facilitator-result");
    assert.equal(new URL(body.QueueTimeOutURL).searchParams.get("action"), "facilitator-timeout");
    if (ambiguous) throw new Error("Synthetic socket timeout");
    return Response.json({ ResponseCode: "0", ConversationID: "conversation-1", OriginatorConversationID: "originator-1" });
  };
  return { calls, outcomes, run: () => runFacilitatorB2c({ contributionId: key(1), store, env, fetcher }) };
};

test("facilitator transfer uses platform funds and one claim across duplicate jobs", async () => {
  const { run, calls, outcomes } = newRunner();
  const results = await Promise.all([run(), run()]);
  assert.deepEqual(results.map(r => r.state).sort(), ["accepted", "hold"]);
  assert.ok(results.every(r => r.settled === false));
  assert.equal(calls.filter(url => url.endsWith("/paymentrequest")).length, 1);
  assert.equal(outcomes[0][0], "accepted");
  assert.equal(outcomes[0][1].dispatchId, key(5));
});
test("wrong source and missing evidence cannot make a payment; timeouts never resend", async () => {
  for (const patch of [{ balanceOwner: "wedding" }, { settlementVerified: false }, { consentCurrent: false }]) {
    const scenario = newRunner({ state: { ...snapshot, ...patch } });
    assert.equal((await scenario.run()).state, "hold");
    assert.equal(scenario.calls.length, 0);
  }
  const scenario = newRunner({ ambiguous: true });
  assert.equal((await scenario.run()).state, "uncertain");
  assert.equal((await scenario.run()).state, "hold");
  assert.equal(scenario.calls.filter(url => url.endsWith("/paymentrequest")).length, 1);
  assert.equal(scenario.outcomes[0][0], "uncertain");
});
test("confirmation needs two matching provider records and the settlement must commit", async () => {
  const dispatchId = key(5);
  const claim = { dispatchId, active: true, lane: "facilitator", revision: 3, account: key(4), destination: snapshot.destination,
    amountMinor: "100", feeMinor: "0", currency: "KES" };
  const receipt = { dispatchId, account: key(4), destination: snapshot.destination, amountMinor: "100", currency: "KES",
    source: "provider_receipt", verified: true, conflicted: false, reference: "R123ABC" };
  const statement = { ...receipt, source: "provider_statement", lineId: "actual-line", debitMinor: "100", feeMinor: "0" };
  const commits = [];
  const store = { loadOpenClaim: async () => claim, settleExact: async args => { commits.push(args); return { settled: true }; } };
  const run = (r, s) => settleFacilitatorB2c({ dispatchId, store, evidenceSource: {
    fetchIndependentEvidence: async () => ({ receipt: r, statement: s })
  } });
  assert.equal((await run(receipt, null)).state, "hold");
  assert.equal((await run(receipt, { ...statement, destination: "254724000002" })).state, "hold");
  assert.equal((await run(receipt, { ...statement, debitMinor: "99" })).state, "hold");
  assert.equal(commits.length, 0);
  assert.equal((await run(receipt, statement)).state, "settled");
  assert.deepEqual(commits, [{ dispatchId, reference: "R123ABC", statementLineId: "actual-line", claimRevision: 3 }]);
});
