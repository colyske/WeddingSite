import { createHash, randomBytes } from "node:crypto";
import { methodOnly, sendJson, supabaseRequest } from "../server/supabase.js";
import { requireAuth } from "../server/auth-middleware.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const ROLES = new Set(["checkin", "usher", "coordinator", "rsvp_support", "dj", "site_manager", "treasurer"]);
const UPDATE_CATEGORIES = new Set(["announcement", "fundraising", "schedule", "reminder", "thank_you", "other"]);
const UPDATE_ACTIONS = new Set(["none", "fund", "registry", "songs", "sponsors", "vip", "rsvp", "details"]);
const emailOk = value => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value) && value.length <= 254;
const hashToken = token => createHash("sha256").update(token).digest("hex");
function expiryOptions(body) {
  const mode = body.expiryMode ?? "event";
  if (!["event", "custom", "none"].includes(mode)) return null;
  if (mode !== "custom") {
    if (body.grantExpiresAt != null) return null;
    return { p_grant_expires_at: null, p_no_expiry: mode === "none" };
  }
  if (typeof body.grantExpiresAt !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(body.grantExpiresAt)) return null;
  const date = new Date(body.grantExpiresAt);
  if (!Number.isFinite(date.getTime())) return null;
  return { p_grant_expires_at: date.toISOString(), p_no_expiry: false };
}
const rpc = (name, body, token) => supabaseRequest(`/rest/v1/rpc/${name}`, {
  method: "POST", body, token
});

export default async function handler(req, res) {
  const action = String(req.query?.action || "");
  const session = await requireAuth(req, res);
  if (!session) return;
  const body = req.body && typeof req.body === "object" ? req.body : {};

  try {
    if (action === "updates-list") {
      if (!methodOnly(req, res, "GET")) return;
      const weddingId = String(req.query.weddingId || "");
      if (!UUID.test(weddingId)) return sendJson(res, 400, { error: "Invalid wedding." });
      const updates = await rpc("get_wedding_updates_for_editor", { p_wedding_id: weddingId }, session.token);
      return sendJson(res, 200, { updates: Array.isArray(updates) ? updates : [] });
    }

    if (action === "updates-save") {
      if (!methodOnly(req, res, "POST")) return;
      const weddingId = String(body.weddingId || "");
      const id = body.id == null || body.id === "" ? null : String(body.id);
      const title = typeof body.title === "string" ? body.title.trim() : "";
      const message = typeof body.body === "string" ? body.body.trim() : "";
      const category = String(body.category || "");
      const status = String(body.status || "");
      const actionKey = String(body.actionKey || "none");
      if (!UUID.test(weddingId) || (id && !UUID.test(id)) || !title || title.length > 120 ||
          !message || message.length > 5000 || !UPDATE_CATEGORIES.has(category) ||
          !["draft", "published"].includes(status) || typeof body.pinned !== "boolean" || !UPDATE_ACTIONS.has(actionKey)) {
        return sendJson(res, 400, { error: "Check the title, message and update options." });
      }
      const saved = await rpc("save_wedding_update", {
        p_wedding_id: weddingId, p_update_id: id, p_title: title, p_body: message,
        p_category: category, p_status: status, p_is_pinned: body.pinned, p_action_key: actionKey
      }, session.token);
      return sendJson(res, 200, { id: saved });
    }

    if (action === "committee-list") {
      if (!methodOnly(req, res, "GET")) return;
      const weddingId = String(req.query.weddingId || "");
      if (!UUID.test(weddingId)) return sendJson(res, 400, { error: "Invalid wedding." });
      const records = await rpc("get_committee_records", { p_wedding_id: weddingId }, session.token);
      return sendJson(res, 200, { records });
    }

    if (action === "committee-create") {
      if (!methodOnly(req, res, "POST")) return;
      const { weddingId, meetingDate, committee, notes, decision = "", owner = "", dueDate = null, category, suggestion = "" } = body;
      const dateOk = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
      const textOk = (value, max, required = false) => typeof value === "string" && value.length <= max && (!required || value.trim().length > 0);
      if (!UUID.test(weddingId || "") || !dateOk(meetingDate) || (dueDate && !dateOk(dueDate)) ||
          !textOk(committee, 120, true) || !textOk(notes, 4000, true) || !textOk(decision, 2000) ||
          !textOk(owner, 120) || !textOk(suggestion, 2000) || !["task", "program", "guest", "budget"].includes(category)) {
        return sendJson(res, 400, { error: "Check the meeting details and try again." });
      }
      const id = await rpc("create_committee_record", {
        p_wedding_id: weddingId, p_meeting_date: meetingDate, p_committee: committee, p_notes: notes,
        p_decision: decision, p_action_owner: owner, p_due_date: dueDate || null, p_category: category, p_suggestion: suggestion
      }, session.token);
      return sendJson(res, 201, { id });
    }

    if (action === "committee-task" || action === "committee-review") {
      if (!methodOnly(req, res, "POST")) return;
      const { weddingId, recordId } = body;
      if (!UUID.test(weddingId || "") || !UUID.test(recordId || "") ||
          (action === "committee-task" ? typeof body.done !== "boolean" : !["approved", "returned"].includes(body.status))) {
        return sendJson(res, 400, { error: "Invalid committee update." });
      }
      await rpc(action === "committee-task" ? "set_committee_task" : "review_committee_suggestion",
        action === "committee-task"
          ? { p_wedding_id: weddingId, p_record_id: recordId, p_done: body.done }
          : { p_wedding_id: weddingId, p_record_id: recordId, p_status: body.status }, session.token);
      return sendJson(res, 200, { updated: true });
    }

    if (action === "treasurer-profile") {
      const weddingId = String(req.method === "GET" ? req.query.weddingId || "" : body.weddingId || "");
      if (!UUID.test(weddingId)) return sendJson(res, 400, { error: "Invalid wedding." });
      if (req.method === "GET") {
        if (!methodOnly(req, res, "GET")) return;
        const profile = await rpc("get_wedding_treasurer_payout_profile", { p_wedding_id: weddingId }, session.token);
        return sendJson(res, 200, { profile: profile || null });
      }
      if (!methodOnly(req, res, "POST")) return;
      if (Object.keys(body).some(key => !["weddingId", "fullName", "mpesaNumber", "confirmed"].includes(key)) ||
          typeof body.fullName !== "string" || body.fullName.trim().length < 2 || body.fullName.trim().length > 120 ||
          typeof body.mpesaNumber !== "string" || body.mpesaNumber.trim().length < 9 || body.mpesaNumber.trim().length > 24 ||
          body.confirmed !== true) {
        return sendJson(res, 400, { error: "Enter your full name and M-Pesa number, then confirm the details." });
      }
      const profile = await rpc("save_wedding_treasurer_payout_profile", {
        p_wedding_id: weddingId, p_full_name: body.fullName.trim(),
        p_mpesa_phone: body.mpesaNumber.trim(), p_confirmed: true
      }, session.token);
      return sendJson(res, 200, { profile });
    }

    if (action === "manage") {
      if (!methodOnly(req, res, "GET")) return;
      const weddingId = String(req.query.weddingId || "");
      if (!UUID.test(weddingId)) return sendJson(res, 400, { error: "Invalid wedding." });
      const team = await rpc("get_wedding_team", { p_wedding_id: weddingId }, session.token);
      return sendJson(res, 200, { team });
    }

    if (action === "invite") {
      if (!methodOnly(req, res, "POST")) return;
      const weddingId = String(body.weddingId || "");
      const role = String(body.role || "");
      const inviteeEmail = String(body.email || "").trim().toLowerCase();
      const expiry = expiryOptions(body);
      if (!UUID.test(weddingId) || !ROLES.has(role) || !emailOk(inviteeEmail) || !expiry) {
        return sendJson(res, 400, { error: "Choose a valid role, helper email address, and access expiry." });
      }
      if (expiry.p_grant_expires_at && new Date(expiry.p_grant_expires_at).getTime() <= Date.now()) {
        return sendJson(res, 400, { error: "Helper access expiry must be in the future." });
      }
      const token = randomBytes(32).toString("base64url");
      const inviteId = await rpc("create_wedding_team_invite", {
        p_wedding_id: weddingId,
        p_role: role,
        p_invitee_email: inviteeEmail,
        p_token_hash: hashToken(token),
        p_expires_days: 7,
        ...expiry
      }, session.token);
      return sendJson(res, 201, {
        inviteId,
        inviteLink: `/team-invite.html?token=${encodeURIComponent(token)}`,
        delivery: "link_created_not_sent",
        expiresInDays: 7
      });
    }

    if (action === "set-expiry") {
      if (!methodOnly(req, res, "POST")) return;
      const weddingId = String(body.weddingId || "");
      const userId = String(body.userId || "");
      const expiry = expiryOptions(body);
      if (!UUID.test(weddingId) || !UUID.test(userId) || !expiry) {
        return sendJson(res, 400, { error: "Choose a valid helper and access expiry." });
      }
      await rpc("set_wedding_team_member_expiry", {
        p_wedding_id: weddingId, p_user_id: userId, ...expiry
      }, session.token);
      return sendJson(res, 200, { updated: true });
    }

    if (action === "revoke-invite" || action === "revoke-member") {
      if (!methodOnly(req, res, "POST")) return;
      const weddingId = String(body.weddingId || "");
      if (!UUID.test(weddingId)) return sendJson(res, 400, { error: "Invalid wedding." });
      if (action === "revoke-invite") {
        const inviteId = String(body.inviteId || "");
        if (!UUID.test(inviteId)) return sendJson(res, 400, { error: "Invalid invitation." });
        await rpc("revoke_wedding_team_invite", { p_wedding_id: weddingId, p_invite_id: inviteId }, session.token);
      } else {
        const userId = String(body.userId || "");
        if (!UUID.test(userId)) return sendJson(res, 400, { error: "Invalid team member." });
        await rpc("revoke_wedding_team_member", { p_wedding_id: weddingId, p_user_id: userId }, session.token);
      }
      return sendJson(res, 200, { revoked: true });
    }

    if (action === "invite-details") {
      if (!methodOnly(req, res, "GET")) return;
      const token = String(req.query.token || "");
      if (!TOKEN.test(token)) return sendJson(res, 400, { error: "Invalid invitation link." });
      const invite = await rpc("get_wedding_team_invite", { p_token_hash: hashToken(token) }, session.token);
      const detail = Array.isArray(invite) ? invite[0] : invite;
      return sendJson(res, 200, { invite: detail });
    }

    if (action === "accept") {
      if (!methodOnly(req, res, "POST")) return;
      const token = String(body.token || "");
      if (!TOKEN.test(token)) return sendJson(res, 400, { error: "Invalid invitation link." });
      const accepted = await rpc("redeem_wedding_team_invite", { p_token_hash: hashToken(token) }, session.token);
      const result = Array.isArray(accepted) ? accepted[0] : accepted;
      return sendJson(res, 200, { accepted: result });
    }

    if (action === "site-content") {
      const weddingId = String(req.method === "GET" ? req.query.weddingId || "" : body.weddingId || "");
      if (!UUID.test(weddingId)) return sendJson(res, 400, { error: "Invalid wedding." });
      if (req.method === "GET") {
        const owned = await supabaseRequest(
          `/rest/v1/weddings?id=eq.${encodeURIComponent(weddingId)}&client_owner_id=eq.${encodeURIComponent(session.user.id)}&select=couple_names,wedding_date,welcome_story,cover_image_url,guest_instructions,public_location,attire_notes,travel_info,faq,page_content`,
          { token: session.token }
        );
        if (owned?.length) return sendJson(res, 200, { siteContent: owned[0] });
        const workspace = await rpc("get_wedding_team_workspace", { p_wedding_id: weddingId }, session.token);
        if (workspace?.can_manage_site !== true || !workspace.site_content) return sendJson(res, 403, { error: "Wedding website access denied." });
        return sendJson(res, 200, { siteContent: workspace.site_content });
      }
      if (!methodOnly(req, res, "POST")) return;
      const patch = body.patch;
      const allowed = new Set(["welcome_story", "cover_image_url", "guest_instructions", "public_location", "attire_notes", "travel_info", "faq", "page_content"]);
      if (!patch || typeof patch !== "object" || Array.isArray(patch) || !Object.keys(patch).length ||
          Object.keys(patch).some(key => !allowed.has(key))) {
        return sendJson(res, 400, { error: "Choose public website content to update." });
      }
      const limits = { welcome_story: 2000, guest_instructions: 1000, public_location: 120, attire_notes: 300, travel_info: 4000 };
      for (const [key, limit] of Object.entries(limits)) {
        if (Object.hasOwn(patch, key) && typeof patch[key] !== "string") return sendJson(res, 400, { error: "Check the website text and try again." });
        if (typeof patch[key] === "string" && patch[key].length > limit) return sendJson(res, 400, { error: "One of the website text fields is too long." });
      }
      if (Object.hasOwn(patch, "cover_image_url")) {
        if (typeof patch.cover_image_url !== "string") return sendJson(res, 400, { error: "Use a public HTTPS photo link." });
        const value = patch.cover_image_url.trim();
        if (value) {
          let url;
          try { url = new URL(value); } catch { return sendJson(res, 400, { error: "Use a public HTTPS photo link." }); }
          if (url.protocol !== "https:" || url.username || url.password || value.length > 2048) return sendJson(res, 400, { error: "Use a public HTTPS photo link." });
          patch.cover_image_url = url.toString();
        } else patch.cover_image_url = null;
      }
      await rpc("save_wedding_manager_site_content", { p_wedding_id: weddingId, p_patch: patch }, session.token);
      return sendJson(res, 200, { saved: true });
    }

    if (action === "workspace") {
      if (!methodOnly(req, res, "GET")) return;
      const weddingId = String(req.query.weddingId || "");
      if (!UUID.test(weddingId)) return sendJson(res, 400, { error: "Invalid wedding." });
      const workspace = await rpc("get_wedding_team_workspace", { p_wedding_id: weddingId }, session.token);
      return sendJson(res, 200, { workspace });
    }

    return sendJson(res, 404, { error: "Unknown action." });
  } catch (error) {
    const message = error.message || "";
    if (/expiry|expires/i.test(message)) {
      return sendJson(res, 400, { error: message.slice(0, 240) });
    }
    if (/invitation is unavailable|email|ownership|access denied|only the couple|team member not found|invitation not found|not found|authentication required/i.test(message)) {
      return sendJson(res, 403, { error: message.slice(0, 240) });
    }
    console.error("wedding team endpoint failed", { action, message });
    return sendJson(res, error.status && error.status < 500 ? error.status : 503, {
      error: error.status && error.status < 500 ? message || "The request could not be completed." : "Wedding team service is temporarily unavailable."
    });
  }
}
