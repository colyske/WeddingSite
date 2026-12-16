import { methodOnly, sendJson } from "../server/supabase.js";
import { publishJournalArticle } from "../server/journal-publisher.js";

export default async function handler(req, res) {
  if (!methodOnly(req, res, "GET")) return;
  if (!process.env.CRON_SECRET) return sendJson(res, 503, { error: "Journal scheduler is not configured." });
  if (req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) return sendJson(res, 401, { error: "Unauthorized." });
  try {
    return sendJson(res, 200, await publishJournalArticle());
  } catch (error) {
    console.error("Journal publication failed", { status: error.status || "unknown" });
    return sendJson(res, 503, { error: "Journal publication failed." });
  }
}
