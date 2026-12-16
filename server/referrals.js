import { methodOnly, sendJson, supabaseRequest } from "./supabase.js";
import { requireAuth } from "./auth-middleware.js";
import { referralError } from "./referral-errors.js";
import { normalizePhone } from "./phone.js";
import { lookupB2cRecipient } from "./daraja-b2c.js";
import { recordFacilitatorNameCheck, publicFacilitatorProfile } from "./recipient-name-evidence.js";

const LEGACY_CODE = /^[a-f0-9]{32}$/i;
const SHORT_CODE = /^[a-hjkmnp-z2-9]{4,32}$/i;
const CODE = /^(?:[a-f0-9]{32}|[a-hjkmnp-z2-9]{4,32})$/i;
const normalizeCode = value => {
  const code = String(value || "");
  return (LEGACY_CODE.test(code) || SHORT_CODE.test(code)) ? code.toLowerCase() : "";
};
const DEFAULT_REFERRAL_CODE = "3b79b3fbb32894bf82dbaf21d2765deb";
const rpc = (name, token, body = {}) => supabaseRequest(`/rest/v1/rpc/${name}`, { token, method: "POST", body });

export default async function handler(req, res) {
  const action = String(req.query?.action || "summary");
  try {
    if (action === "validate") {
      if (!methodOnly(req, res, "GET")) return;
      const code = String(req.query?.code || "").toLowerCase();
      // Keep anonymous validation for high-entropy legacy codes only; short aliases are not enumerable.
      if (!LEGACY_CODE.test(code)) return sendJson(res, 400, { error: "Invalid referral code." });
      return sendJson(res, 200, await rpc("referral_validate_code", undefined, { p_code: code }));
    }
    if (action === "public-rate") {
      if (!methodOnly(req, res, "GET")) return;
      return sendJson(res, 200, await rpc("referral_public_rate"));
    }
    const session = await requireAuth(req, res);
    if (!session) return;
    if (action === "summary" || action === "disclosure") {
      if (!methodOnly(req, res, "GET")) return;
      return sendJson(res, 200, await rpc(action === "summary" ? "referral_my_summary" : "referral_disclosure", session.token));
    }
    if (action === "manual-payout-summary") {
      if (!methodOnly(req, res, "GET")) return;
      return sendJson(res, 200, await rpc("facilitator_manual_payout_summary", session.token));
    }
    if (action === "facilitator-profile") {
      if (!["GET", "POST"].includes(req.method)) {
        res.setHeader("Allow", "GET, POST");
        return sendJson(res, 405, { error: "Method not allowed." });
      }
      if (req.method === "GET") {
        const profile = await rpc("facilitator_own_payout_profile", session.token);
        return profile
          ? sendJson(res, 200, publicFacilitatorProfile(profile))
          : sendJson(res, 403, { error: "Activate your Brand Ambassador Dashboard before adding your details." });
      }
      let profileBody;
      try { profileBody = typeof req.body === "string" ? JSON.parse(req.body) : req.body; }
      catch { return sendJson(res, 400, { error: "Enter your full name and M-Pesa number." }); }
      const fullName = String(profileBody?.fullName || "").trim();
      const mpesaNumber = normalizePhone(profileBody?.mpesaNumber);
      if (fullName.length < 2 || fullName.length > 120) return sendJson(res, 400, { error: "Enter your full name using 2 to 120 characters." });
      if (!/^254[17][0-9]{8}$/.test(mpesaNumber)) return sendJson(res, 400, { error: "Enter a valid Kenyan M-Pesa number with country code, for example +254 7XX XXX XXX." });
      const profile = await rpc("facilitator_own_payout_profile", session.token, {
        p_full_name: fullName, p_mpesa_number: mpesaNumber
      });
      return profile
        ? sendJson(res, 200, { ok: true, ...publicFacilitatorProfile(profile) })
        : sendJson(res, 403, { error: "Activate your Brand Ambassador Dashboard before adding your details." });
    }
    if (action === "facilitator-name-lookup") {
      if (!methodOnly(req, res, "POST")) return;
      let body;
      try { body = typeof req.body === "string" ? JSON.parse(req.body) : req.body; }
      catch { return sendJson(res, 400, { error: "Save your Brand Ambassador details before checking the number." }); }
      if (body?.confirmed !== true) return sendJson(res, 400, { error: "Confirm that you want Safaricom to check your saved M-Pesa number." });
      const profile = await rpc("facilitator_own_payout_profile", session.token);
      const mpesaNumber = normalizePhone(profile?.mpesaNumber);
      if (!/^254[17][0-9]{8}$/.test(mpesaNumber)) return sendJson(res, 409, { error: "Save a valid M-Pesa number before checking it." });
      const expectedName = profile.fullName || "";
      const result = await lookupB2cRecipient(mpesaNumber, { expectedName });
      const evidenceRecorded = await recordFacilitatorNameCheck({ userId: session.user.id, profile, result });
      if (profile.recipientRevision && !evidenceRecorded) {
        return sendJson(res, 409, { error: "Your payout details changed during the name check. Reload and check the saved number again." });
      }
      return sendJson(res, 200, { ...result, expectedName, evidenceRecorded });
    }
    if (!["consent", "capture"].includes(action)) return sendJson(res, 404, { error: "Unknown referral action." });
    if (!methodOnly(req, res, "POST")) return;
    let body;
    try { body = typeof req.body === "string" ? JSON.parse(req.body) : req.body; }
    catch { return sendJson(res, 400, { error: "Invalid JSON request." }); }
    if (!body || Array.isArray(body) || typeof body !== "object") return sendJson(res, 400, { error: "Invalid referral request." });
    if (action === "capture") {
      const code = normalizeCode(body.code);
      if (!code) return sendJson(res, 400, { error: "Invalid referral code." });
      if (body.isDefault !== undefined && typeof body.isDefault !== "boolean") {
        return sendJson(res, 400, { error: "Invalid referral request." });
      }
      if (body.isDefault === true && code !== DEFAULT_REFERRAL_CODE) {
        return sendJson(res, 400, { error: "Invalid default referral code." });
      }
      const intentId = await rpc(body.isDefault ? "referral_capture_default" : "referral_capture",
        session.token, { p_code: code });
      return sendJson(res, 200, { intent_id: intentId });
    }
    if (typeof body.optedIn !== "boolean" || body.termsVersion !== "client-referrals-v1") {
      return sendJson(res, 400, { error: "Review the current referral terms." });
    }
    return sendJson(res, 200, await rpc("referral_set_consent", session.token, {
      p_opted_in: body.optedIn, p_terms_version: body.termsVersion
    }));
  } catch (error) {
    const [status, message] = referralError(error);
    if (action === "facilitator-name-lookup" && error?.name === "RecipientLookupError") {
      console.error("Brand Ambassador recipient check failed:", error.recipientLookupCode, error.providerStatus || "no_http_status");
    } else console.error("Referral request failed:", action, status);
    return sendJson(res, status, { error: message });
  }
}
