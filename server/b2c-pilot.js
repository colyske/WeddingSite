// The pilot path only observes. It must never call a payout or reserve funds.
const uuid = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ""));
export async function inspectB2cPilot({ weddingId, rpc, providerReady, automaticApprovalGate }) {
  if (!uuid(weddingId)) return { mode: "shadow", fundsMoved: false, blockers: ["invalid_pilot_wedding"] };
  const w = await rpc("b2c_pilot_observation", { p_wedding_id: weddingId }, undefined, true);
  if (!w || w.published !== true || w.currency !== "KES") return { mode: "shadow", fundsMoved: false, blockers: ["pilot_wedding_not_ready"] };
  const c = w.paymentEvidence || {};
  const blockers = [];
  if (!Number.isSafeInteger(c.count) || c.count < 1) blockers.push("no_confirmed_live_collection");
  if (c.feePendingCount !== 0) blockers.push("collection_provider_fee_pending");
  if (!Number.isSafeInteger(c.approvedSettlementCount) || c.approvedSettlementCount < c.count) blockers.push("verified_custody_allocation_missing");
  if (w.fundingConfigured !== true) blockers.push("funding_policy_incomplete");
  if (w.limitsConfigured !== true) blockers.push("pilot_limits_not_configured");
  if (w.coupleRecipientEvidence !== true) blockers.push("couple_recipient_not_verified_and_approved");
  if (w.facilitatorNameEvidence !== true) blockers.push("facilitator_name_evidence_missing");
  if (w.coupleHasPriorClaim !== false) blockers.push("existing_or_unknown_couple_payout_claim");
  if (w.policyEnabled !== true || providerReady !== true) blockers.push("live_dispatch_off");
  if (w.autoApprovalConfigured !== true || automaticApprovalGate !== true) blockers.push("automatic_approval_off");
  // Until these integrations exist, never represent a pilot as money-movement ready.
  blockers.push("facilitator_dispatch_not_wired", "automatic_reconciliation_not_wired");
  return { mode: "shadow", fundsMoved: false, canDispatch: false, currency: "KES", collections: {
    grossMinor: c.grossMinor, coupleNetMinor: c.coupleNetMinor, facilitatorEarnedMinor: c.facilitatorEarnedMinor
  }, blockers };
}
