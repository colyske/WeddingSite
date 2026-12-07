import { methodOnly, sendJson, supabaseRequest } from "./supabase.js";
import { requireAuth } from "./auth-middleware.js";
import { referralError } from "./referral-errors.js";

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
