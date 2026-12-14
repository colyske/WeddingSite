import { createHash, randomBytes, randomUUID } from "node:crypto";
import { supabaseRequest } from "./supabase.js";
import { inspectB2cPilot } from "./b2c-pilot.js";
import { encryptInitiatorCredential, oauthToken, paymentRequest, providerReadiness, submitPayment, validConversation } from "./daraja-b2c.js";

export const capabilityHash = value => createHash("sha256").update(value).digest("hex");
const rpcDefault = (name, body, token, service = false) =>
  supabaseRequest(`/rest/v1/rpc/${name}`, { method: "POST", body, token, service });
export const b2cReadiness = (env = process.env) => ({
  ...providerReadiness(env), autoApprovalGate: env.DARAJA_B2C_AUTO_APPROVAL_ENABLED === "true"
});

export async function dispatchB2c(payoutId, key, {
  env = process.env, rpc = rpcDefault, fetcher = fetch, encryptCredential = encryptInitiatorCredential
} = {}) {
  if (!b2cReadiness(env).ready) throw new Error("B2C: Dispatch prerequisites missing; no reservation or provider call made.");
  const credential = encryptCredential(env);
  const token = randomBytes(32).toString("hex");
  const hash = capabilityHash(token);
  const dispatch = await rpc("b2c_claim", {
    p_id: payoutId, p_key: key, p_callback_hash: hash,
    p_shortcode: env.DARAJA_B2C_SHORTCODE || env.DARAJA_SHORTCODE,
    p_command: env.DARAJA_B2C_COMMAND_ID || "BusinessPayment",
    p_auto: env.DARAJA_B2C_AUTO_APPROVAL_ENABLED === "true"
  }, undefined, true);
  if (!dispatch?.claimed) return { dispatched: false, state: dispatch?.state, alreadyClaimed: true };
  const record = (kind, evidence) => rpc("b2c_event", {
    p_id: dispatch.id, p_hash: hash, p_kind: kind,
    p_key: capabilityHash(JSON.stringify({ kind, evidence })), p_evidence: evidence
  }, undefined, true);
  try {
    const request = paymentRequest(dispatch, token, credential, env);
    const accessToken = await oauthToken({ env, fetcher });
    const acceptance = await submitPayment(request, accessToken, { env, fetcher });
    const state = await record("accepted", acceptance);
    return { dispatchId: dispatch.id, dispatched: true, state, accepted: true, settled: false,
      held: state === "account_held", conflict: state === "account_held" };
  } catch {
    // The durable shared execution claim survives transport, OAuth and DB failures.
    // No errors/raw provider responses are logged: they may contain credentials.
    console.error("B2C dispatch requires reconciliation", dispatch.id);
    await record("uncertain", { reason: "transport_acceptance_or_persistence_uncertain" });
    return { dispatchId: dispatch.id, dispatched: false, state: "uncertain", reconciliationRequired: true };
  }
}

export function callbackEvidence(body) {
  const result = body?.Result;
  if (!result || typeof result !== "object" || Array.isArray(result) ||
      !validConversation(result.ConversationID) || !validConversation(result.OriginatorConversationID)) return null;
  const code = result.ResultCode;
  if (!(Number.isSafeInteger(code) || (typeof code === "string" && /^-?\d{1,8}$/.test(code)))) return null;
  const parameters = result.ResultParameters?.ResultParameter;
  const receipt = Array.isArray(parameters)
    ? parameters.find(item => item?.Key === "TransactionReceipt")?.Value
    : null;
  const transactionId = typeof result.TransactionID === "string" ? result.TransactionID : receipt;
  return {
    conversation_id: result.ConversationID, originator_id: result.OriginatorConversationID,
    result_code: String(Number(code)),
    transaction_id: typeof transactionId === "string" && /^[A-Za-z0-9]{1,120}$/.test(transactionId)
      ? transactionId : null,
    // Parameter meanings/recipient identity are NOT inferred from position or name text.
    payload_sha256: capabilityHash(JSON.stringify(body))
  };
}

export async function receiveB2cCallback(dispatchId, token, kind, body, { rpc = rpcDefault } = {}) {
  if (!/^[a-f0-9]{64}$/.test(token || "") || !["result", "timeout"].includes(kind)) {
    throw new Error("B2C: Invalid callback capability.");
  }
  const hash = capabilityHash(token);
  const context = await rpc("b2c_callback_context", { p_id: dispatchId, p_hash: hash }, undefined, true);
  if (!context?.id) throw new Error("B2C: Invalid callback capability.");
  const parsed = callbackEvidence(body);
  const bound = parsed && context.conversation_id === parsed.conversation_id && context.originator_id === parsed.originator_id;
  // Persist early callbacks by capability as inconclusive observations. Acceptance
  // binding can race them; no callback ever settles or frees shared reservations.
  const eventKind = bound ? kind : kind === "timeout" ? "timeout" : "uncertain";
  const evidence = bound ? parsed : {
    ...(parsed || {}),
    reason: parsed ? "unbound_or_mismatched_conversation" : "unverified_callback_schema",
    payload_sha256: capabilityHash(JSON.stringify(body))
  };
  const state = await rpc("b2c_event", {
    p_id: dispatchId, p_hash: hash, p_kind: eventKind,
    p_key: capabilityHash(JSON.stringify({ kind, body })), p_evidence: evidence
  }, undefined, true);
  return { state, held: state === "account_held", conflict: state === "account_held",
    reconciliationRequired: true, settled: false };
}

export async function runB2cWorker({ env = process.env, rpc = rpcDefault, fetcher = fetch, encryptCredential } = {}) {
  // Hard fail closed to the named, one-bid pilot. While this switch is enabled,
  // the general payout candidate queue is never read or dispatched.
  if (env.DARAJA_B2C_PILOT_ONLY === "true") {
    return runOneBidPilot({ env, rpc, fetcher, encryptCredential });
  }
  if (env.DARAJA_B2C_AUTOMATIC_ENABLED === "true") {
    return runAutomaticPayouts({ env, rpc, fetcher, encryptCredential });
  }
  // Setting the one-wedding shadow mode cannot dispatch even if both gates are accidentally on.
  if (env.DARAJA_B2C_SHADOW_WEDDING_ID !== undefined) {
    const readiness = b2cReadiness(env);
    return inspectB2cPilot({ weddingId: env.DARAJA_B2C_SHADOW_WEDDING_ID, rpc,
      providerReady: readiness.ready, automaticApprovalGate: readiness.autoApprovalGate });
  }
  // An explicitly bounded staging mode never runs the normal dispatch loop.
  if (env.DARAJA_B2C_STAGE_WEDDING_ID !== undefined || env.DARAJA_B2C_STAGE_CONTRIBUTION_ID !== undefined) {
    const validId = v => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
    if (!validId(env.DARAJA_B2C_STAGE_WEDDING_ID) || !validId(env.DARAJA_B2C_STAGE_CONTRIBUTION_ID)) {
      return { mode: "staging", state: "invalid_target", transferSent: false };
    }
    const readiness = b2cReadiness(env);
    if (!readiness.ready || !readiness.autoApprovalGate) {
      return { mode: "staging", state: "automatic_policy_off", transferSent: false };
    }
    const staged = await rpc("stage_b2c_couple_pilot", {
      p_wedding: env.DARAJA_B2C_STAGE_WEDDING_ID,
      p_contribution: env.DARAJA_B2C_STAGE_CONTRIBUTION_ID
    }, undefined, true);
    return { ...staged, mode: "staging", transferSent: false };
  }
  await rpc("b2c_mark_stale", {}, undefined, true);
  if (!b2cReadiness(env).ready) return { held: true, reason: "deployment_prerequisites" };
  const candidates = await rpc("b2c_candidates", {}, undefined, true);
  const results = [];
  // Skip held candidates, but make at most one provider attempt per invocation.
  for (const id of candidates.slice(0, 10)) {
    try {
      const result = await dispatchB2c(id, randomUUID(), { env, rpc, fetcher, encryptCredential });
      results.push(result);
      if (!result.alreadyClaimed) break;
    }
    catch {
      console.error("B2C candidate held", id);
      await rpc("b2c_candidate_hold", { p_id: id }, undefined, true);
      results.push({ payoutId: id, held: true, reason: "policy_funds_recipient_or_approval" });
    }
  }
  return { results };
}

// Event-driven wake-up used only after a verified live collection or confirmed
// B2C transfer. The scheduled worker remains the recovery path if this invocation
// fails or the automatic policy is disabled.
export async function wakeAutomaticB2cWorker(options = {}) {
  const env = options.env || process.env;
  if (env.DARAJA_B2C_PILOT_ONLY === "true" || env.DARAJA_B2C_AUTOMATIC_ENABLED !== "true") {
    return { mode: "automatic", state: "event_trigger_disabled", transfersSent: false };
  }
  const first = await runB2cWorker(options);
  if (first.transferAccepted || first.reconciliationRequired || first.results?.some(item =>
      item.transferAccepted || item.reconciliationRequired)) return first;
  const retryable = new Set([
    "no_eligible_transfer", "candidate_lookup_failed", "invalid_candidate_list",
    "collection_fee_assessment_failed", "pilot_prepare_failed", "pilot_queue_read_failed",
    "pilot_claim_failed", "daraja_authentication_failed"
  ]);
  if (!retryable.has(first.state)) return first;
  await new Promise(resolve => setTimeout(resolve, 750));
  const retry = await runB2cWorker(options);
  return { ...retry, retryCount: 1, firstAttemptState: first.state };
}

async function runAutomaticPayouts({ env, rpc, fetcher, encryptCredential }) {
  const readiness = b2cReadiness(env);
  if (!readiness.ready || !readiness.autoApprovalGate) {
    return { mode: "automatic", state: "dispatch_off", transfersSent: false };
  }
  let candidates;
  try { candidates = await rpc("b2c_auto_candidates", {}, undefined, true); }
  catch { return { mode: "automatic", state: "candidate_lookup_failed", transfersSent: false }; }
  if (!Array.isArray(candidates)) return { mode: "automatic", state: "invalid_candidate_list", transfersSent: false };
  let lastBlocker = null;
  for (const contributionId of candidates.slice(0, 50)) {
    if (typeof contributionId !== "string" || !/^[0-9a-f-]{36}$/i.test(contributionId)) continue;
    const result = await runOneBidPilot({ env, rpc, fetcher, encryptCredential, contributionId });
    if (result.transferAccepted || result.reconciliationRequired) return { ...result, mode: "automatic" };
    if (result.state) lastBlocker = result;
  }
  if (lastBlocker) return { ...lastBlocker, mode: "automatic", candidatesChecked: Math.min(candidates.length, 50), transfersSent: false };
  return { mode: "automatic", state: "no_eligible_transfer", candidatesChecked: Math.min(candidates.length, 50), transfersSent: false };
}

async function runOneBidPilot({ env, rpc, fetcher, encryptCredential = encryptInitiatorCredential, contributionId = env.DARAJA_B2C_PILOT_CONTRIBUTION_ID }) {
  if (typeof contributionId !== "string" || !/^[0-9a-f-]{36}$/i.test(contributionId)) {
    return { mode: "one_bid_pilot", state: "pilot_target_not_configured", transfersSent: false };
  }
  const readiness = b2cReadiness(env);
  if (!readiness.ready || !readiness.autoApprovalGate) {
    return { mode: "one_bid_pilot", state: "dispatch_off", transfersSent: false };
  }
  let contributions;
  try {
    contributions = await supabaseRequest(
      `/rest/v1/contributions?id=eq.${contributionId}&select=id,wedding_id,provider_name,provider_reference,pledged_amount_minor,currency,payment_status,verified_provider_payment,provider_fee_pending,provider_fee_minor,payment_environment,daraja_shortcode,daraja_merchant_request_id,settlement_route,funds_available_at`,
      { service: true });
  } catch {
    return { mode: "one_bid_pilot", state: "contribution_lookup_failed", transfersSent: false };
  }
  const c = contributions?.[0];
  if (!c || c.provider_name !== "daraja" || c.payment_environment !== "live" ||
      c.settlement_route !== "platform_wallet" || c.payment_status !== "paid" ||
      c.verified_provider_payment !== true) {
    return { mode: "one_bid_pilot", state: "confirmed_collection_missing", transfersSent: false };
  }
  if (c.provider_fee_pending || c.provider_fee_minor === null) {
    let feeAssessment;
    try {
      feeAssessment = await rpc("record_daraja_pilot_tariff_fee", { p_contribution: c.id }, undefined, true);
    } catch {
      return { mode: "one_bid_pilot", state: "collection_fee_assessment_failed", transfersSent: false };
    }
    if (!feeAssessment || !["assessed", "already_assessed"].includes(feeAssessment.state)) {
      return { mode: "one_bid_pilot", state: feeAssessment?.state || "collection_fee_assessment_failed", transfersSent: false };
    }
  }
  let prepared;
  try { prepared = await rpc("b2c_one_bid_pilot_prepare", { p_contribution: contributionId }, undefined, true); }
  catch { return { mode: "one_bid_pilot", state: "pilot_prepare_failed", transfersSent: false }; }
  if (!prepared || !["ready", "already_staged"].includes(prepared.state)) {
    return { mode: "one_bid_pilot", ...prepared, transfersSent: false };
  }
  let next;
  try { next = await rpc("b2c_one_bid_pilot_next", { p_contribution: contributionId }, undefined, true); }
  catch { return { mode: "one_bid_pilot", state: "pilot_queue_read_failed", transfersSent: false }; }
  if (next?.state !== "ready" || !next.id) {
    return { mode: "one_bid_pilot", ...next, transfersSent: false,
      confirmedCount: prepared.transfers?.filter(item => item.state === "confirmed").length || 0 };
  }

  // Prepare credentials before taking the irreversible, single-attempt claim.
  let credential;
  try { credential = encryptCredential(env); }
  catch { return { mode: "one_bid_pilot", state: "security_credential_unavailable", transfersSent: false }; }
  let accessToken;
  try { accessToken = await oauthToken({ env, fetcher }); }
  catch { return { mode: "one_bid_pilot", state: "daraja_authentication_failed", transfersSent: false }; }
  const callbackToken = randomBytes(32).toString("hex");
  const callbackHash = capabilityHash(callbackToken);
  let claim;
  try {
    claim = await rpc("b2c_one_bid_pilot_claim", {
      p_id: next.id, p_hash: callbackHash,
      p_shortcode: env.DARAJA_B2C_SHORTCODE || env.DARAJA_SHORTCODE,
      p_command: env.DARAJA_B2C_COMMAND_ID || "BusinessPayment"
    }, undefined, true);
  } catch { return { mode: "one_bid_pilot", state: "pilot_claim_failed", transfersSent: false }; }
  if (claim?.claimed !== true) return { mode: "one_bid_pilot", state: claim?.state || "claim_not_acquired", transfersSent: false };

  const record = (kind, evidence) => rpc("b2c_one_bid_pilot_event", {
    p_id: claim.id, p_hash: callbackHash, p_kind: kind,
    p_key: capabilityHash(JSON.stringify({ kind, evidence })), p_evidence: evidence
  }, undefined, true);
  try {
    const request = paymentRequest({ id: claim.id, msisdn: claim.msisdn, amount_minor: claim.amount_minor,
      shortcode: claim.shortcode, command_id: claim.command_id }, callbackToken, credential, env);
    for (const [field, action] of [["ResultURL", "pilot-result"], ["QueueTimeOutURL", "pilot-timeout"]]) {
      const url = new URL(request[field]);
      url.searchParams.set("action", action);
      url.searchParams.set("transfer", claim.id);
      url.searchParams.delete("dispatch");
      request[field] = url.toString();
    }
    const accepted = await submitPayment(request, accessToken, { env, fetcher });
    const state = await record("accepted", accepted);
    return { mode: "one_bid_pilot", state, lane: next.lane, amountMinor: claim.amount_minor,
      transferAccepted: true, transferConfirmed: false };
  } catch {
    // Once claimed, do not retry an ambiguous provider submission. Reconciliation
    // or the callback must resolve it before any later attempt is considered.
    await record("uncertain", { reason: "provider_acceptance_or_persistence_uncertain" }).catch(() => {});
    return { mode: "one_bid_pilot", state: "uncertain", lane: next.lane,
      transferAccepted: false, reconciliationRequired: true };
  }
}

export async function receiveB2cOneBidPilotCallback(transferId, token, kind, body, { rpc = rpcDefault } = {}) {
  if (!/^[a-f0-9]{64}$/.test(token || "") || !["result", "timeout"].includes(kind)) {
    throw new Error("B2C pilot: Invalid callback capability.");
  }
  const hash = capabilityHash(token);
  const context = await rpc("b2c_one_bid_pilot_context", { p_id: transferId, p_hash: hash }, undefined, true);
  if (!context?.id) throw new Error("B2C pilot: Invalid callback capability.");
  const parsed = callbackEvidence(body);
  const evidence = parsed || { reason: "unverified_callback_schema", payload_sha256: capabilityHash(JSON.stringify(body)) };
  const state = await rpc("b2c_one_bid_pilot_event", {
    p_id: transferId, p_hash: hash, p_kind: kind,
    p_key: capabilityHash(JSON.stringify({ kind, body })), p_evidence: evidence
  }, undefined, true);
  return { state, transferConfirmed: state === "confirmed", settled: state === "confirmed" };
}

