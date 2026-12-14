import { createHash, randomBytes } from "node:crypto";
import { encryptInitiatorCredential, oauthToken, paymentRequest, providerReadiness, submitPayment } from "./daraja-b2c.js";
import { planAutonomousKesPayout, reconcileAutonomousKesPayout } from "./autonomous-payout-rules.js";

const id = value => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const hash = value => createHash("sha256").update(value).digest("hex");

export async function runFacilitatorB2c({ contributionId, store, env = process.env, fetcher = fetch,
  encryptCredential = encryptInitiatorCredential }) {
  const held = reason => ({ state: "hold", reason, settled: false });
  if (!id(contributionId)) return held("invalid_contribution");
  if (env.DARAJA_FACILITATOR_B2C_ENABLED !== "true" || !providerReadiness(env).ready ||
      env.DARAJA_B2C_AUTO_APPROVAL_ENABLED !== "true") return held("dispatch_off");
  // Only a storage adapter that reads verified platform commission records is eligible.
  // Never supply the couple's wallet as the funding account.
  const snapshot = await store.inspect(contributionId);
  if (snapshot?.contributionId !== contributionId || !id(snapshot.recipientRevision) ||
      !id(snapshot.platformCommissionAccountId) || !id(snapshot.facilitatorId) ||
      !/^254[17][0-9]{8}$/.test(snapshot.destination || "")) return held("invalid_commission_snapshot");
  const plan = planAutonomousKesPayout({ ...snapshot, beneficiary: "facilitator" });
  if (plan.state !== "candidate") return { ...plan, settled: false };

  // Failure obtaining OAuth cannot happen after the claim. The claim is the point
  // after which provider submissions must never be retried on an ambiguous result.
  const credential = encryptCredential(env);
  const accessToken = await oauthToken({ env, fetcher });
  const capability = randomBytes(32).toString("hex");
  const claim = await store.claimExact({ contributionId, facilitatorId: snapshot.facilitatorId,
    recipientRevision: snapshot.recipientRevision, accountId: snapshot.platformCommissionAccountId,
    destination: snapshot.destination, amountMinor: plan.amountMinor,
    feeMinor: plan.providerFeeMinor, capabilityHash: hash(capability) });
  if (claim?.acquired !== true) return held("already_claimed_or_inputs_changed");
  if (!id(claim.id)) return held("invalid_claim");
  const safeFields = { contributionId, dispatchId: claim.id };
  try {
    if (claim.contributionId !== contributionId || claim.facilitatorId !== snapshot.facilitatorId ||
        claim.recipientRevision !== snapshot.recipientRevision || claim.accountId !== snapshot.platformCommissionAccountId ||
        claim.destination !== snapshot.destination || String(claim.amountMinor) !== plan.amountMinor ||
        String(claim.feeMinor) !== plan.providerFeeMinor) throw new Error("Claim changed");
    const request = paymentRequest({ id: claim.id, msisdn: claim.destination,
      amount_minor: claim.amountMinor, shortcode: claim.shortcode, command_id: claim.command },
      capability, credential, env);
    // Distinct callback actions cannot collide with or settle couple dispatches.
    for (const [field, action] of [["ResultURL", "facilitator-result"], ["QueueTimeOutURL", "facilitator-timeout"]]) {
      const url = new URL(request[field]);
      url.searchParams.set("action", action);
      request[field] = url.toString();
    }
    const acceptance = await submitPayment(request, accessToken, { env, fetcher });
    await store.recordAcceptance({ ...safeFields, ...acceptance });
    return { ...safeFields, state: "accepted", settled: false };
  } catch {
    // Includes network timeouts, ambiguous responses and persistence failure.
    await store.recordUncertain(safeFields);
    return { ...safeFields, state: "uncertain", settled: false };
  }
}

export async function settleFacilitatorB2c({ dispatchId, store, evidenceSource }) {
  if (!id(dispatchId)) return { state: "hold", reason: "invalid_dispatch" };
  const claim = await store.loadOpenClaim(dispatchId);
  if (!claim || claim.dispatchId !== dispatchId || claim.lane !== "facilitator") {
    return { state: "hold", reason: "claim_not_found" };
  }
  // Adapter separately authenticates results fetched from the provider. This
  // function does not accept a raw webhook or an operator's Paid flag as input.
  const { receipt, statement } = await evidenceSource.fetchIndependentEvidence(dispatchId);
  const match = reconcileAutonomousKesPayout(claim, receipt, statement);
  if (match.state !== "eligible_for_atomic_settlement") return match;
  // The accounting adapter must atomically consume the unique provider debit
  // line and credit the facilitator's payout history; concurrent retries are safe.
  const result = await store.settleExact({ dispatchId, reference: match.reference,
    statementLineId: match.statementLineId, claimRevision: claim.revision });
  if (result?.settled !== true) return { state: "hold", reason: "settlement_not_committed" };
  return { state: "settled", dispatchId, reference: match.reference };
}
