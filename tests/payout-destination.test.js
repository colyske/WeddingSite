import test from "node:test";
import assert from "node:assert/strict";
import weddings from "../api/weddings.js";

test("payout destination records consent independently of payments and keeps the caller's authority", async () => {
  const id = "550e8400-e29b-41d4-a716-446655440000", calls = [];
  const env = { SUPABASE_URL: process.env.SUPABASE_URL, SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY };
  Object.assign(process.env, { SUPABASE_URL: "https://db.example.test", SUPABASE_ANON_KEY: "fixture" });
  let owned = true;
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input);
    if (url.pathname === "/auth/v1/user") return Response.json({ id });
    if (url.pathname === "/rest/v1/profiles") return Response.json([{ platform_role: "client" }]);
    calls.push({ path: url.pathname, body: JSON.parse(init.body || "{}"), token: init.headers.Authorization });
    if (!owned) return Response.json({ message: "DESTINATION: Wedding owner access required." }, { status: 400 });
    return Response.json({ state: "self_confirmed", partnerSlot: 1 });
  };
  const invoke = async (body, method = "POST") => {
    const res = { setHeader() {}, status(code) { this.statusCode = code; return this; },
      end(payload) { this.data = JSON.parse(payload); }, json(body) { this.data = body; } };
    await weddings({ method, query: { action: "payout-destination", weddingId: id }, headers: { authorization: "Bearer fixture" }, body }, res);
    return res;
  };
  const good = { partner: 1, recipientRevision: "a".repeat(64), phoneFirst: "+254724000001", phoneSecond: "0724000001", riskAccepted: true };
  try {
    for (const patch of [{ amountMinor: 4700 }, { riskAccepted: false }, { phoneSecond: "0724000002" }, { partner: 3 }]) {
      assert.equal((await invoke({ ...good, ...patch })).statusCode, 400);
    }
    assert.equal(calls.length, 0);
    const reply = await invoke(good);
    assert.equal(reply.statusCode, 200);
    assert.deepEqual(reply.data, { destination: { state: "self_confirmed", partnerSlot: 1 }, transferSent: false });
    assert.deepEqual(calls, [{ path: "/rest/v1/rpc/save_wedding_payout_destination", token: "Bearer fixture", body: {
      p_wedding: id, p_partner: 1, p_revision: good.recipientRevision, p_international: good.phoneFirst,
      p_local: good.phoneSecond, p_risk_accepted: true
    } }]);
    assert.equal((await invoke({}, "GET")).statusCode, 200);
    assert.equal(calls[1].path, "/rest/v1/rpc/wedding_payout_destination");
    owned = false;
    assert.equal((await invoke(good)).statusCode, 404);
  } finally {
    globalThis.fetch = oldFetch;
    for (const [k, v] of Object.entries(env)) v === undefined ? delete process.env[k] : process.env[k] = v;
  }
});
