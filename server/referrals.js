import { methodOnly, sendJson, supabaseRequest } from "./supabase.js";
import { requireAuth } from "./auth-middleware.js";
import { referralError } from "./referral-errors.js";
import { normalizePhone } from "./phone.js";
import { lookupB2cRecipient } from "./daraja-b2c.js";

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
      const userId = encodeURIComponent(session.user.id);
      const profilePath = `/rest/v1/referral_accounts?user_id=eq.${userId}&select=facilitator_full_name,mpesa_number`;
      const accounts = await supabaseRequest(profilePath, { service: true });
      if (!accounts?.length) return sendJson(res, 403, { error: "Activate your facilitator dashboard before adding your details." });
      if (req.method === "GET") return sendJson(res, 200, {
        fullName: accounts[0].facilitator_full_name || "",
        mpesaNumber: accounts[0].mpesa_number || ""
      });
      let profileBody;
      try { profileBody = typeof req.body === "string" ? JSON.parse(req.body) : req.body; }
      catch { return sendJson(res, 400, { error: "Enter your full name and M-Pesa number." }); }
      const fullName = String(profileBody?.fullName || "").trim();
      const mpesaNumber = normalizePhone(profileBody?.mpesaNumber);
      if (!fullName || fullName.length > 120) return sendJson(res, 400, { error: "Enter your full name using 1 to 120 characters." });
      if (!mpesaNumber) return sendJson(res, 400, { error: "Enter a valid M-Pesa number with country code, for example +254 7XX XXX XXX." });
      await supabaseRequest(`/rest/v1/referral_accounts?user_id=eq.${userId}`, {
        service: true, method: "PATCH",
        body: { facilitator_full_name: fullName, mpesa_number: mpesaNumber }
      });
      return sendJson(res, 200, { ok: true, fullName, mpesaNumber });
    }
    if (action === "facilitator-name-lookup") {
      if (!methodOnly(req, res, "POST")) return;
      let body;
      try { body = typeof req.body === "string" ? JSON.parse(req.body) : req.body; }
      catch { return sendJson(res, 400, { error: "Save your facilitator details before checking the number." }); }
      if (body?.confirmed !== true) return sendJson(res, 400, { error: "Confirm that you want Safaricom to check your saved M-Pesa number." });
      const userId = encodeURIComponent(session.user.id);
      const rows = await supabaseRequest(`/rest/v1/referral_accounts?user_id=eq.${userId}&select=facilitator_full_name,mpesa_number`, { service: true });
      const account = rows?.[0];
      const mpesaNumber = normalizePhone(account?.mpesa_number);
      if (!account || !mpesaNumber) return sendJson(res, 409, { error: "Save a valid M-Pesa number before checking it." });
      const result = await lookupB2cRecipient(mpesaNumber, { expectedName: account.facilitator_full_name || "" });
      return sendJson(res, 200, { ...result, expectedName: account.facilitator_full_name || "" });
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
    console.error("Referral request failed:", action, status);
    return sendJson(res, status, { error: message });
  }
}
