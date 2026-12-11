import { methodOnly, sendJson, supabaseRequest } from "../server/supabase.js";
import { requireAuth } from "../server/auth-middleware.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CATEGORIES = new Set(["announcement", "fundraising", "schedule", "reminder", "thank_you", "other"]);
const ACTIONS = new Set(["none", "fund", "registry", "songs", "sponsors", "vip", "rsvp", "details"]);
const rpc = (name, body, token) => supabaseRequest(`/rest/v1/rpc/${name}`, { method: "POST", body, token });

export default async function handler(req, res) {
  const session = await requireAuth(req, res);
  if (!session) return;
  const action = String(req.query?.action || "");
  const body = req.body && typeof req.body === "object" ? req.body : {};
  try {
    if (action === "list") {
      if (!methodOnly(req, res, "GET")) return;
      const weddingId = String(req.query.weddingId || "");
      if (!UUID.test(weddingId)) return sendJson(res, 400, { error: "Invalid wedding." });
      const updates = await rpc("get_wedding_updates_for_editor", { p_wedding_id: weddingId }, session.token);
      return sendJson(res, 200, { updates: Array.isArray(updates) ? updates : [] });
    }
    if (action === "save") {
      if (!methodOnly(req, res, "POST")) return;
      const weddingId = String(body.weddingId || "");
      const id = body.id == null || body.id === "" ? null : String(body.id);
      const title = typeof body.title === "string" ? body.title.trim() : "";
      const message = typeof body.body === "string" ? body.body.trim() : "";
      const category = String(body.category || "");
      const status = String(body.status || "");
      const actionKey = String(body.actionKey || "none");
      if (!UUID.test(weddingId) || (id && !UUID.test(id)) || !title || title.length > 120 ||
          !message || message.length > 5000 || !CATEGORIES.has(category) ||
          !["draft", "published"].includes(status) || typeof body.pinned !== "boolean" || !ACTIONS.has(actionKey)) {
        return sendJson(res, 400, { error: "Check the title, message and update options." });
      }
      const saved = await rpc("save_wedding_update", {
        p_wedding_id: weddingId, p_update_id: id, p_title: title, p_body: message,
        p_category: category, p_status: status, p_is_pinned: body.pinned, p_action_key: actionKey
      }, session.token);
      return sendJson(res, 200, { id: saved });
    }
    return sendJson(res, 404, { error: "Unknown update action." });
  } catch (error) {
    const message = error.message || "";
    if (/access denied|not found|authentication required/i.test(message)) return sendJson(res, 403, { error: message.slice(0, 200) });
    console.error("wedding updates endpoint failed", { action, message });
    return sendJson(res, 503, { error: "Wedding updates are temporarily unavailable. Please try again." });
  }
}
