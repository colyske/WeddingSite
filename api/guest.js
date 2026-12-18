import { handleShowcaseActivity } from "../server/showcase-activity.js";
import { publicExperiences } from "../server/fund-experiences.js";
import { methodOnly, sendJson, supabaseRequest } from "../server/supabase.js";
import { handleBlogAction } from "../server/blog-api.js";
import { requireAuth } from "../server/auth-middleware.js";
import { isPastWedding } from "../server/wedding-time.js";
import { createHmac } from "node:crypto";
import { normalizePhone, phoneKeyEmail } from "../server/phone.js";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { canonicalWeddingUrl, classifyHost, isSubdomainSlug, weddingBaseDomain } from "../server/site-hosts.js";
import { SHOWCASE_SLUG, LEGACY_SHOWCASE_SLUG, isShowcase, currentShowcase, showcaseBids, showcaseLedger, showcaseFundraising, showcaseExtras, showcaseExperiences, showcaseExperienceCampaigns } from "../server/showcase.js";
import { contentError } from "../server/content-policy.js";
import "../social-links.js";
import { publicWeddingStyle } from "../server/wedding-style.js";
import { collectionCapabilities } from "../server/collection-capabilities.js";
import { readPlatformDefaultCurrency } from "../server/platform-currency.js";

const BRAND = "Join Our Wedding";
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const OG_IMAGE = "https://images.unsplash.com/photo-1519741497674-611481863552?auto=format&fit=crop&w=1200&q=80";

function ogDetails(site) {
  if (!site?.id) return { title: BRAND, desc: "Create and share your wedding website at joinourwedding.site.", image: OG_IMAGE };
  const when = site.wedding_date ? String(site.wedding_date).slice(0, 10) : "";
  let image = OG_IMAGE;
  try {
    const cover = new URL(site.cover_image_url);
    if (cover.protocol === "https:" && !cover.username && !cover.password) image = cover.toString();
  } catch {}
  return {
    title: `${site.couple_names} are getting married`,
    desc: `You are invited${when ? " - " + when : ""}${site.public_location ? " - " + site.public_location : ""}. RSVP, send wishes and save the date.`,
    image
  };
}

let guestTemplate = null;
async function renderGuestPage(site, { base }) {
  guestTemplate ||= await readFile(join(process.cwd(), "guest.html"), "utf8");
  const { title, desc, image } = ogDetails(site);
  const url = canonicalWeddingUrl(site.slug, { base });
  const meta = `<title>${esc(title)} · ${BRAND}</title>
  <link rel="canonical" href="${esc(url)}">
  <meta name="description" content="${esc(desc)}">
  <meta property="og:type" content="website"><meta property="og:site_name" content="${BRAND}">
  <meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">
  <meta property="og:url" content="${esc(url)}"><meta property="og:image" content="${esc(image)}">
  <meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title)}">
  <meta name="twitter:description" content="${esc(desc)}"><meta name="twitter:image" content="${esc(image)}">`;
  return guestTemplate.replace(/<title>[^<]*<\/title>/, meta);
}

function notFoundPage(base, previouslyPublished = false) {
  if (previouslyPublished) {
    const home = base ? `https://${base}/` : "/";
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>A little wedding-site pause · ${BRAND}</title>
<style>
:root{color-scheme:light}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;font:16px/1.65 Georgia,serif;color:#203a31;background:radial-gradient(ellipse at 12% 12%,#f7dfdc 0,transparent 35%),radial-gradient(ellipse at 88% 86%,#efe6cb 0,transparent 38%),#fbf8f1}
main{position:relative;max-width:680px;width:100%;padding:clamp(30px,7vw,68px);text-align:center;background:#fffdf8;border:1px solid #d8cba8;border-radius:32px 32px 12px 32px;box-shadow:0 24px 70px #203a311c;overflow:hidden}
.ornament{font-size:56px;line-height:1;color:#c77c79;animation:float 3.6s ease-in-out infinite}.sparkle{position:absolute;color:#bd9853;font-size:19px;animation:twinkle 2s ease-in-out infinite}.s1{left:12%;top:18%}.s2{right:14%;top:25%;animation-delay:.7s}.s3{right:18%;bottom:16%;animation-delay:1.1s}
.eyebrow{margin:22px 0 8px;text-transform:uppercase;letter-spacing:.18em;font:600 .78rem/1.4 system-ui,sans-serif;color:#8a7142}h1{font-size:clamp(2.25rem,8vw,4.2rem);line-height:1.05;font-weight:400;margin:.2em 0 .35em}p{max-width:490px;margin:0 auto 1.5rem;color:#4c5d53}.note{font:500 .95rem/1.5 system-ui,sans-serif;color:#395649}.home{display:inline-flex;align-items:center;gap:.5rem;padding:13px 21px;border-radius:999px;color:white;background:#244b3a;text-decoration:none;font:600 .92rem system-ui,sans-serif;box-shadow:0 8px 20px #244b3a30}.home:hover{background:#18382b;transform:translateY(-1px)}@keyframes float{50%{transform:translateY(-8px) rotate(-4deg)}}@keyframes twinkle{50%{opacity:.35;transform:scale(.78)}}@media(prefers-reduced-motion:reduce){*,*:before,*:after{animation:none!important;transition:none!important}}
</style></head>
<body><main><span class="sparkle s1" aria-hidden="true">✦</span><span class="sparkle s2" aria-hidden="true">✧</span><span class="sparkle s3" aria-hidden="true">✦</span>
<div class="ornament" aria-hidden="true">♡</div><p class="eyebrow">A little pause in the plans</p>
<h1>This wedding site is taking a breather</h1>
<p>The link is working. The couple has temporarily taken their wedding page offline while they make updates. Please check back a little later for the celebration.</p>
<p class="note">The page will be ready to welcome you again when the couple brings it back.</p>
<a class="home" href="${esc(home)}">Return to Join Our Wedding <span aria-hidden="true">→</span></a></main></body></html>`;
  }
  const home = base ? `https://${base}/` : "/";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>Wedding site not found · ${BRAND}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.6 Georgia,serif;background:#f7f3ea;color:#203a31;text-align:center;padding:2rem}a{color:#8a6d2f;font-weight:600}</style></head>
<body><main><h1>This wedding site isn't available</h1><p>The address may be mistyped, or the couple hasn't published their site yet.</p>
<p><a href="${esc(home)}">Go to ${esc(base || "Join Our Wedding")}</a></p></main></body></html>`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (value, max) => (typeof value === "string" ? value.trim().slice(0, max) : "");

// Best-effort per-instance rate limiter (the database unique index is the real dedupe).
const hits = new Map();
function limited(key, max, windowMs) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter(t => now - t < windowMs);
  arr.push(now);
  hits.set(key, arr);
  if (hits.size > 5000) hits.clear();
  return arr.length > max;
}
const clientHash = (req, slug) => {
  const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "").split(",")[0].trim();
  const key = process.env.WEDDINGSITE_HASH_SALT || process.env.SUPABASE_SERVICE_ROLE_KEY || "weddingsite";
  return createHmac("sha256", key).update(`${slug}|${ip}|${req.headers["user-agent"] || ""}`).digest("hex").slice(0, 32);
};
const REF = /^[a-f0-9]{8}$/;
const normPhone = normalizePhone;
const phoneIn = p => `in.(${p},%2B${p})`;

const refFor = async (weddingId, rsvpId) => {
  try {
    const r = await supabaseRequest(`/rest/v1/guest_rsvps?id=eq.${rsvpId}&wedding_id=eq.${weddingId}&select=ref_code`, { service: true });
    return r?.[0]?.ref_code || "";
  } catch { return ""; }
};

// Helper: resolve wedding ID from slug (for guest operations)
async function resolveWeddingId(slug, rpc) {
  if (!slug) return null;
  const rows = await rpc("get_public_wedding", { p_slug: slug });
  return rows?.[0]?.id || null;
}

// Public, unauthenticated guest endpoints. Every write goes through a SECURITY DEFINER RPC;
// anonymous clients have no direct table access and never receive platform fees or guest emails.
export default async function handler(req, res) {
  const action = String(req.query?.action || "");
  if (action.startsWith("journal-")) return handleBlogAction(req, res, action);
  const rpc = (name, body, options = {}) => supabaseRequest(`/rest/v1/rpc/${name}`, { ...options, method: "POST", body });

  try {
    if (action === "showcase-activity") {
      if (req.method === "POST" && contentError(req.body)) return sendJson(res,400,{error:"Please use the designated contact fields."});
      return await handleShowcaseActivity(req,res,clientHash);
    }
    const invalidContent = req.method === "POST" && contentError(req.body);
    if (invalidContent) return sendJson(res, 400, { error: invalidContent });
    const sample = [req.query.slug, req.query.weddingId, req.body?.slug, req.body?.weddingSlug, req.body?.weddingId].some(isShowcase);
    if (sample && req.method !== "GET") return sendJson(res, 403, { error: "Showcase: payments, RSVPs and messages are disabled." });
    if (action === "style") {
      if (!methodOnly(req, res, "GET")) return;
      const style = await publicWeddingStyle(String(req.query.slug || "").toLowerCase());
      if (!style) return sendJson(res, 404, { error: "This wedding is not available for public design reuse." });
      return sendJson(res, 200, { style });
    }
    if (action === "platform-currency") {
      if (!methodOnly(req, res, "GET")) return;
      // Display preference only: exposed solely while it has a ready guest-payment option.
      let currency = null, failed = false;
      try {
        const code = await readPlatformDefaultCurrency();
        if (code && (await collectionCapabilities()).some(item => item.code === code)) currency = code;
      } catch (error) { failed = true; console.error("Public platform currency unavailable:", error.message); }
      res.status(200).setHeader("Content-Type", "application/json; charset=utf-8");
      res.setHeader("Cache-Control", failed ? "no-store" : "public, max-age=0, s-maxage=300");
      return res.end(JSON.stringify({ currency }));
    }
    if (sample && action === "site") return sendJson(res, 200, { wedding: currentShowcase() });
    if (sample && action === "leaderboard") return sendJson(res, 200, { bids: showcaseBids });
    if (sample && action === "updates") return sendJson(res, 200, { updates: [
      { id: "showcase-update-1", title: "A little update from us", body: "Thank you for helping us bring our celebration together. We’re looking forward to welcoming you.", category: "announcement", is_pinned: true, action_key: "fund", published_at: "2026-11-01T09:00:00Z" },
      { id: "showcase-update-2", title: "The song list is growing", body: "Keep sharing the songs you would love to hear on our wedding day.", category: "fundraising", is_pinned: false, action_key: "songs", published_at: "2026-10-20T09:00:00Z" },
      { id: "showcase-update-3", title: "Please remember to RSVP", body: "Let us know if you can join us so we can plan a warm welcome for everyone.", category: "reminder", is_pinned: false, action_key: "rsvp", published_at: "2026-10-10T09:00:00Z" }
    ] });
    if (sample && action === "ledger") {
      const offset = Math.max(0, parseInt(req.query.offset || "0") || 0);
      const limit = Math.min(50, Math.max(1, parseInt(req.query.limit || "50") || 50));
      const ledger = showcaseLedger.slice(offset, offset + limit);
      return sendJson(res, 200, { ledger, hasMore: offset + ledger.length < showcaseLedger.length,
        nextOffset: offset + ledger.length });
    }
    if (sample && action === "fundraising") return sendJson(res, 200, { ...showcaseFundraising, campaigns: [...showcaseFundraising.campaigns, ...showcaseExperienceCampaigns], experiences: showcaseExperiences });
    if (sample && action === "extras") return sendJson(res, 200, showcaseExtras);
    if (sample && action === "rsvp-count") return sendJson(res, 200, { count: 126 });
    if (action === "updates") {
      if (!methodOnly(req, res, "GET")) return;
      const slug = String(req.query.slug || "").toLowerCase();
      if (!/^[a-z0-9-]{3,80}$/.test(slug)) return sendJson(res, 404, { error: "Wedding not found." });
      const updates = await rpc("get_public_wedding_updates", { p_slug: slug });
      return sendJson(res, 200, { updates: Array.isArray(updates) ? updates : [] });
    }
    if (action === "site") {
      if (!methodOnly(req, res, "GET")) return;
      const slug = String(req.query.slug || "").toLowerCase();
      if (!/^[a-z0-9-]{3,80}$/.test(slug)) return sendJson(res, 404, { error: "Wedding not found." });
      const wedding = await rpc("get_public_wedding_site", { p_slug: slug });
      if (!wedding?.id) {
        const paused = await supabaseRequest(
          `/rest/v1/weddings?slug=eq.${encodeURIComponent(slug)}&unpublished_at=not.is.null&archived_at=is.null&select=id&limit=1`,
          { service: true }
        ).then(rows => Boolean(rows?.length)).catch(() => false);
        return sendJson(res, paused ? 410 : 404, paused
          ? { error: "This wedding site has been temporarily taken offline by the couple.", unpublished: true }
          : { error: "This wedding site is not published." });
      }
      return sendJson(res, 200, { wedding });
    }

    if (action === "page") {
      if (!methodOnly(req, res, "GET")) return;
      const base = weddingBaseDomain() || "joinourwedding.site";
      const host = classifyHost(req.headers["x-forwarded-host"] || req.headers.host, base);
      if (host.kind === "root") {
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader("Cache-Control", "public, max-age=0, s-maxage=300");
        return res.end(await readFile(join(process.cwd(), "index.html"), "utf8"));
      }
      if (host.kind === "reserved") {
        res.statusCode = 308;
        res.setHeader("Location", `https://${base}/`);
        return res.end();
      }
      const slug = host.kind === "wedding" ? host.slug : "";
      if (slug === LEGACY_SHOWCASE_SLUG) {
        const destination = new URL(canonicalWeddingUrl(SHOWCASE_SLUG, { base }));
        for (const [key, value] of Object.entries(req.query || {})) {
          if (key === "action" || value == null) continue;
          for (const item of Array.isArray(value) ? value : [value]) destination.searchParams.append(key, String(item));
        }
        res.statusCode = 308;
        res.setHeader("Location", destination.toString());
        res.setHeader("Cache-Control", "public, max-age=300");
        return res.end();
      }
      const site = isShowcase(slug) ? currentShowcase() : slug ? await rpc("get_public_wedding_site", { p_slug: slug }).catch(() => null) : null;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Cache-Control", "public, max-age=0, s-maxage=60");
      res.setHeader("Vary", "Host");
      if (!site?.id) {
        const paused = await supabaseRequest(
          `/rest/v1/weddings?slug=eq.${encodeURIComponent(slug)}&unpublished_at=not.is.null&archived_at=is.null&select=id&limit=1`,
          { service: true }
        ).then(rows => Boolean(rows?.length)).catch(() => false);
        res.statusCode = paused ? 200 : 404;
        res.setHeader("Cache-Control", paused ? "no-store" : "public, max-age=0, s-maxage=60");
        return res.end(notFoundPage(base, paused));
      }
      res.statusCode = 200;
      return res.end(await renderGuestPage(site, { base }));
    }

    if (action === "og") {
      if (!methodOnly(req, res, "GET")) return;
      const slug = String(req.query.slug || "").toLowerCase();
      const site = isShowcase(slug) ? currentShowcase() : /^[a-z0-9-]{3,80}$/.test(slug) ? await rpc("get_public_wedding_site", { p_slug: slug }).catch(() => null) : null;
      const ref = REF.test(String(req.query.ref || "")) ? String(req.query.ref) : "";
      if (site?.id && weddingBaseDomain() && isSubdomainSlug(slug)) {
        res.statusCode = 308;
        res.setHeader("Location", canonicalWeddingUrl(site.slug || slug, { params: { ref } }));
        res.setHeader("Cache-Control", "public, max-age=300");
        return res.end();
      }
      const host = req.headers["x-forwarded-host"] || req.headers.host || "weddingsite-six-bice.vercel.app";
      const origin = `https://${String(host).replace(/[^a-z0-9.:-]/gi, "")}`;
      const target = `/guest.html?slug=${encodeURIComponent(slug)}${ref ? `&ref=${ref}` : ""}`;
      const { title, desc, image } = ogDetails(site);
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Cache-Control", "public, max-age=300");
      return res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:type" content="website"><meta property="og:site_name" content="${BRAND}">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${esc(origin + "/w/" + slug)}"><meta property="og:image" content="${esc(image)}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}"><meta name="twitter:image" content="${esc(image)}">
<meta http-equiv="refresh" content="0;url=${esc(target)}"></head><body><p><a href="${esc(target)}">Open the wedding site</a></p><script>location.replace(${JSON.stringify(target)})</script></body></html>`);
    }
    if (action === "visit") {
      if (!methodOnly(req, res, "POST")) return;
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const slug = String(body.slug || "").toLowerCase();
      if (!/^[a-z0-9-]{3,80}$/.test(slug)) return sendJson(res, 400, { error: "Invalid wedding." });
      const hash = clientHash(req, slug);
      if (limited(`v|${hash}`, 30, 60000)) return sendJson(res, 429, { error: "Too many requests." });
      const weddingId = await resolveWeddingId(slug, rpc);
      if (!weddingId) return sendJson(res, 404, { error: "Wedding not found." });
      const ref = REF.test(String(body.ref || "")) ? String(body.ref) : "";
      await supabaseRequest("/rest/v1/site_visits?on_conflict=wedding_id,ref_code,visitor_hash,day", { service: true, method: "POST", prefer: "resolution=ignore-duplicates,return=minimal", body: { wedding_id: weddingId, ref_code: ref, visitor_hash: hash } });
      return sendJson(res, 200, { ok: true });
    }

    if (action === "extras") {
      if (!methodOnly(req, res, "GET")) return;
      const slug = String(req.query.slug || "").toLowerCase();
      const weddingId = /^[a-z0-9-]{3,80}$/.test(slug) ? await resolveWeddingId(slug, rpc) : null;
      if (!weddingId) return sendJson(res, 404, { error: "Wedding not found." });
      const [w, wishes] = await Promise.all([
        supabaseRequest(`/rest/v1/weddings?id=eq.${weddingId}&select=faq,travel_info`, { service: true }),
        supabaseRequest(`/rest/v1/guest_wishes?wedding_id=eq.${weddingId}&status=eq.approved&select=author_name,message,created_at&order=created_at.desc&limit=50`, { service: true })
      ]);
      return sendJson(res, 200, { faq: w?.[0]?.faq || [], travel: w?.[0]?.travel_info || "", wishes: wishes || [] });
    }

    if (action === "wish") {
      if (!methodOnly(req, res, "POST")) return;
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const slug = String(body.slug || "").toLowerCase();
      const name = text(body.name, 80), message = text(body.message, 500);
      if (!name || !message) return sendJson(res, 400, { error: "Please add your name and a message." });
      if (limited(`w|${clientHash(req, slug)}`, 5, 600000)) return sendJson(res, 429, { error: "Please wait a little before sending another wish." });
      const weddingId = /^[a-z0-9-]{3,80}$/.test(slug) ? await resolveWeddingId(slug, rpc) : null;
      if (!weddingId) return sendJson(res, 404, { error: "Wedding not found." });
      await supabaseRequest("/rest/v1/guest_wishes", { service: true, method: "POST", prefer: "return=minimal", body: { wedding_id: weddingId, author_name: name, message } });
      return sendJson(res, 200, { message: "Thank you! Your wish will appear once the couple approves it." });
    }

    if (action === "sponsor-enquiry") {
      return sendJson(res, 410, { error: "Free and in-kind sponsorship enquiries are no longer available. Choose a paid sponsor package if listed." });
    }

    if (action === "leaderboard") {
      if (!methodOnly(req, res, "GET")) return;
      const slug = String(req.query.slug || "").toLowerCase();
      
      let weddingId = String(req.query.weddingId || "");
      if (!UUID.test(weddingId)) {
        if (!slug) return sendJson(res, 400, { error: "Invalid wedding." });
        weddingId = await resolveWeddingId(slug, rpc);
        if (!weddingId) return sendJson(res, 404, { error: "Wedding not found." });
      }
      
      const bids = await rpc("get_dj_leaderboard", { p_wedding_id: weddingId });
      return sendJson(res, 200, { bids: bids || [] });
    }

    if (action === "ledger") {
      if (!methodOnly(req, res, "GET")) return;
      const slug = String(req.query.slug || "").toLowerCase();
      
      let weddingId = String(req.query.weddingId || "");
      if (!UUID.test(weddingId)) {
        if (!slug) return sendJson(res, 400, { error: "Invalid wedding." });
        weddingId = await resolveWeddingId(slug, rpc);
        if (!weddingId) return sendJson(res, 404, { error: "Wedding not found." });
      }
      
      const settings = (await supabaseRequest(`/rest/v1/weddings?id=eq.${encodeURIComponent(weddingId)}&published_at=not.is.null&archived_at=is.null&select=revenue_features`, { service: true }))?.[0];
      if (!settings) return sendJson(res, 404, { error: "Wedding not found." });
      const offset = Math.max(0, parseInt(req.query.offset || "0") || 0);
      const limit = Math.min(50, Math.max(1, parseInt(req.query.limit || "50") || 50));
      const rows = await rpc("get_published_contributions_page", { p_wedding_id: weddingId, p_offset: offset, p_limit: limit });
      const features = settings.revenue_features || {};
      const featureForType = {
        "Song bid": "song_requests", "Sponsorship": "sponsors", "Featured sponsorship": "featured_sponsors",
        "VIP reservation": "vip_seating", "Registry gift": "giving"
      };
      const ledger = (rows || []).filter(row => {
        const feature = featureForType[row.contribution_type];
        return !feature || features[feature] !== false;
      });
      return sendJson(res, 200, { ledger, hasMore: (rows || []).length === limit,
        nextOffset: offset + (rows || []).length });
    }

    if (action === "rsvp" || action === "bid") {
      if (!methodOnly(req, res, "POST")) return;
      const body = req.body && typeof req.body === "object" ? req.body : {};
      
      let weddingId = String(body.weddingId || "");
      if (!UUID.test(weddingId)) {
        const slug = String(body.weddingSlug || body.slug || "").toLowerCase();
        if (!slug) return sendJson(res, 400, { error: "Invalid wedding." });
        weddingId = await resolveWeddingId(slug, rpc);
        if (!weddingId) return sendJson(res, 404, { error: "Wedding not found." });
      }
      
      const wd = await supabaseRequest(`/rest/v1/weddings?id=eq.${weddingId}&published_at=not.is.null&archived_at=is.null&select=wedding_date,time_zone,revenue_features`, { service: true });
      if (!wd?.length) return sendJson(res, 404, { error: "Wedding not found." });
      if (action === "bid" && wd[0].revenue_features?.song_requests === false) {
        return sendJson(res, 409, { error: "DJ song requests are not currently available for this wedding." });
      }
      if (isPastWedding(wd[0].wedding_date, wd[0].time_zone)) {
        return sendJson(res, 410, { error: "This wedding has taken place, so RSVPs and bids are closed. Thank you for celebrating with us!" });
      }

      if (action === "rsvp") {
        try {
          const phone = normPhone(body.guestPhone);
          if (!phone) return sendJson(res, 400, { error: "Please enter your phone number (with country code if it is not Kenyan)." });
          const attending = body.attending === true;
          const plusOnes = Math.min(10, Math.max(0, parseInt(body.plusOnes || 0) || 0));
          const cfg = (await supabaseRequest(`/rest/v1/weddings?id=eq.${weddingId}&select=currency,rsvp_fee_minor,extra_guest_fee_minor,premium_diet_fee_minor,premium_diet_options`, { service: true }))?.[0] || {};
          const lines = [];
          if (attending) {
            if (cfg.rsvp_fee_minor > 0) lines.push({ label: "RSVP fee", amount_minor: Number(cfg.rsvp_fee_minor) });
            if (plusOnes > 0 && cfg.extra_guest_fee_minor > 0) lines.push({ label: `Extra guests (${plusOnes} x fee)`, amount_minor: plusOnes * Number(cfg.extra_guest_fee_minor) });
            const diet = text(body.dietaryPreference, 60).toLowerCase();
            if (diet && cfg.premium_diet_fee_minor > 0 && (cfg.premium_diet_options || []).some(o => String(o).toLowerCase() === diet)) {
              lines.push({ label: "Premium dietary preference", amount_minor: Number(cfg.premium_diet_fee_minor) });
            }
          }
          const totalMinor = lines.reduce((s, l) => s + l.amount_minor, 0);
          if (totalMinor > 0) {
            return sendJson(res, 402, {
              needsPayment: true,
              quote: { lines, totalMinor, currency: cfg.currency },
              purchaseAction: "rsvp",
              message: "Complete verified checkout before this paid RSVP is saved."
            });
          }
          const existing = await supabaseRequest(`/rest/v1/guest_rsvps?wedding_id=eq.${weddingId}&phone=${phoneIn(phone)}&select=guest_email&order=created_at.asc&limit=1`, { service: true });
          const keyEmail = existing?.[0]?.guest_email || text(body.guestEmail, 254).toLowerCase() || phoneKeyEmail(phone);
          const result = await rpc("submit_rsvp_with_pass", {
            p_wedding_id: weddingId,
            p_guest_email: keyEmail,
            p_guest_name: text(body.guestName, 100),
            p_attending: body.attending === true,
            p_dietary_requested: Boolean(text(body.dietaryPreference, 60) || text(body.dietaryNotes, 240)),
            p_dietary_notes: [text(body.dietaryPreference, 60), text(body.dietaryNotes, 180)].filter(Boolean).join(": ").slice(0, 240),
            p_plus_one_count: Math.max(0, parseInt(body.plusOnes || 0))
          });
          const rsvp = Array.isArray(result) ? result[0] : result;
          if (!rsvp || !["confirmed", "declined"].includes(rsvp.status) || !rsvp.rsvp_id) {
            const full = rsvp?.status === "full";
            return sendJson(res, full ? 409 : 400, { error: rsvp?.message || "RSVP could not be saved." });
          }
          const partyNames = body.attending === true && Number(body.plusOnes) > 0 ? text(body.partyNames, 400) : "";
          const extra = { phone, ...(partyNames ? { party_names: partyNames } : {}) };
          if (Object.keys(extra).length) {
            try { await supabaseRequest(`/rest/v1/guest_rsvps?id=eq.${rsvp.rsvp_id}`, { service: true, method: "PATCH", prefer: "return=minimal", body: extra }); }
            catch (e) { console.error("rsvp extras save failed:", e.message); }
          }
          let refCode = "";
          try {
            const mine = await supabaseRequest(`/rest/v1/guest_rsvps?id=eq.${rsvp.rsvp_id}&select=ref_code,referred_by_code`, { service: true });
            refCode = mine?.[0]?.ref_code || "";
            const by = String(body.ref || "");
            if (REF.test(by) && by !== refCode && !mine?.[0]?.referred_by_code) {
              const owner = await supabaseRequest(`/rest/v1/guest_rsvps?wedding_id=eq.${weddingId}&ref_code=eq.${by}&select=id`, { service: true });
              if (owner?.length) await supabaseRequest(`/rest/v1/guest_rsvps?id=eq.${rsvp.rsvp_id}`, { service: true, method: "PATCH", prefer: "return=minimal", body: { referred_by_code: by } });
            }
          } catch (e) { console.error("referral attribution failed:", e.message); }
          return sendJson(res, 200, { message: rsvp.message, status: rsvp.status, rsvpId: rsvp.rsvp_id, refCode, lines });
        } catch (error) {
          return sendJson(res, error.message.includes("capacity") ? 409 : 400, { error: error.message || "RSVP failed." });
        }
      }

      if (action === "bid") {
        return sendJson(res, 402, {
          needsPayment: true,
          purchaseAction: "song_bid",
          message: "Song bids must complete verified checkout before they are added."
        });
      }
    }

    if (action === "rsvp-count") {
      if (!methodOnly(req, res, "GET")) return;
      const slug = String(req.query.slug || "").toLowerCase();
      if (!/^[a-z0-9-]{3,80}$/.test(slug)) return sendJson(res, 404, { error: "Wedding not found." });
      
      const weddingId = await resolveWeddingId(slug, rpc);
      if (!weddingId) return sendJson(res, 404, { error: "Wedding not found." });
      
      const count = await rpc("get_rsvp_count", { p_wedding_id: weddingId });
      return sendJson(res, 200, { count: count?.[0]?.count || 0 });
    }

    if (action === "contribution-status") {
      if (!methodOnly(req, res, "GET")) return;
      const slug = String(req.query.slug || "").toLowerCase();
      if (!/^[a-z0-9-]{3,80}$/.test(slug)) return sendJson(res, 404, { error: "Wedding not found." });
      const progress = await rpc("get_public_celebration_progress", { p_slug: slug });
      return sendJson(res, 200, { hasContribution: Number(progress?.raised_minor || 0) > 0 });
    }

    if (action === "fundraising") {
      if (!methodOnly(req, res, "GET")) return;
      const slug = String(req.query.slug || "").toLowerCase();
      if (!/^[a-z0-9-]{3,80}$/.test(slug)) return sendJson(res, 404, { error: "Wedding not found." });
      
      const weddingId = await resolveWeddingId(slug, rpc);
      if (!weddingId) return sendJson(res, 404, { error: "Wedding not found." });
      
      const [result, campaigns, sponsorAuction, settings, celebration, experiences] = await Promise.all([
        rpc("get_public_fundraising", { p_slug: slug }),
        rpc("get_public_campaigns", { p_slug: slug }),
        rpc("get_public_sponsor_auction", { p_slug: slug }).catch(() => ({ enabled: false })),
        supabaseRequest(`/rest/v1/weddings?id=eq.${encodeURIComponent(weddingId)}&published_at=not.is.null&archived_at=is.null&select=revenue_features`, { service: true }),
        rpc("get_public_celebration_progress", { p_slug: slug }),
        publicExperiences(weddingId)
      ]);
      const features = settings?.[0]?.revenue_features || {};
      return sendJson(res, 200, {
        ...(result || { tiers: [], vip: null, sponsors: [] }),
        experiences: features.giving === false ? {} : experiences,
        campaigns: features.giving === false ? [] : (campaigns || []).map(c => c.id !== celebration?.campaign_id ? c : {
          ...c, raised_minor: celebration.raised_minor,
          milestones: (c.milestones || []).map(m => ({ ...m, reached: celebration.campaign_raised_minor >= m.target_minor }))
        }),
        celebration: features.giving === false ? null : celebration,
        sponsorAuction: features.featured_sponsors === false ? { enabled: false } : sponsorAuction || { enabled: false }
      });
    }

    if (action === "browse") {
      if (!methodOnly(req, res, "GET")) return;
      const offset = Math.max(0, parseInt(req.query.offset || "0"));
      const limit = Math.min(50, Math.max(1, parseInt(req.query.limit || "12")));
      
      const weddings = await rpc("list_published_weddings_paginated", { p_offset: offset, p_limit: limit });
      return sendJson(res, 200, { weddings: weddings || [] });
    }

    if (action === "wedding") {
      if (!methodOnly(req, res, "GET")) return;
      const slug = String(req.query.slug || "").toLowerCase();
      if (!/^[a-z0-9-]{3,80}$/.test(slug)) return sendJson(res, 404, { error: "Wedding not found." });
      const wedding = await rpc("get_public_wedding_site", { p_slug: slug });
      if (!wedding?.id) return sendJson(res, 404, { error: "This wedding site is not published." });
      return sendJson(res, 200, wedding);
    }

    if (action === "guest-pass") {
      // E-card: retrieve guest RSVP data for QR pass display
      // Security: Only returns guest's own data; no direct table access; goes through RPC
      if (!methodOnly(req, res, "GET")) return;
      const slug = String(req.query.slug || "").toLowerCase();
      const guestId = String(req.query.guest_id || "");
      if (!/^[a-z0-9-]{3,80}$/.test(slug)) return sendJson(res, 404, { error: "Wedding not found." });
      if (!UUID.test(guestId)) return sendJson(res, 400, { error: "Invalid guest." });
      
      const weddingId = await resolveWeddingId(slug, rpc);
      if (!weddingId) return sendJson(res, 404, { error: "Wedding not found." });
      
      try {
        const guest = await rpc("get_guest_pass_data", { p_wedding_id: weddingId, p_guest_id: guestId });
        if (!guest || guest.length === 0) return sendJson(res, 404, { error: "Guest not found." });
        return sendJson(res, 200, guest[0]);
      } catch (error) {
        return sendJson(res, 403, { error: "Cannot retrieve guest data." });
      }
    }

    if (action === "seating") {
      if (!methodOnly(req, res, "GET")) return;
      const slug = String(req.query.slug || "").toLowerCase();
      if (!/^[a-z0-9-]{3,80}$/.test(slug)) return sendJson(res, 404, { error: "Wedding not found." });
      if (limited(`seat|${clientHash(req, slug)}`, 12, 10 * 60 * 1000)) return sendJson(res, 429, { error: "Too many lookups. Please try again in a few minutes." });
      const phone = normPhone(req.query.phone);
      if (!phone) return sendJson(res, 400, { error: "Enter the phone number the couple has on their guest list (with country code if it is not Kenyan)." });
      const weddingId = await resolveWeddingId(slug, rpc);
      if (!weddingId) return sendJson(res, 404, { error: "Wedding not found." });
      const rows = await supabaseRequest(`/rest/v1/guests?wedding_id=eq.${weddingId}&phone=${phoneIn(phone)}&select=name,table_number&limit=1`, { service: true });
      if (!rows?.length) return sendJson(res, 404, { error: "We could not find that phone number on the guest list. Try the number on your invitation, or ask the couple to update or re-import the guest list with your phone number." });
      return sendJson(res, 200, { name: rows[0].name, table: rows[0].table_number || null });
    }

    if (action === "pass-lookup") {
      if (!methodOnly(req, res, "GET")) return;
      const slug = String(req.query.slug || "").toLowerCase();
      if (!/^[a-z0-9-]{3,80}$/.test(slug)) return sendJson(res, 404, { error: "Wedding not found." });
      const weddingId = await resolveWeddingId(slug, rpc);
      if (!weddingId) return sendJson(res, 404, { error: "Wedding not found." });
      const code = String(req.query.code || "").trim();
      const email = String(req.query.email || "").trim().toLowerCase();
      if (UUID.test(code)) {
        const result = await rpc("get_guest_pass_data", { p_wedding_id: weddingId, p_guest_id: code });
        if (!result?.length) return sendJson(res, 404, { error: "No pass found for that code." });
        return sendJson(res, 200, { rsvpId: code, guestName: result[0].name, refCode: await refFor(weddingId, code) });
      }
      if (email.length >= 5 && email.length <= 254 && email.includes("@")) {
        const rows = await rpc("lookup_guest_pass", { p_wedding_id: weddingId, p_email: email });
        if (!rows?.length) return sendJson(res, 404, { error: "No pass found for that email." });
        return sendJson(res, 200, { rsvpId: rows[0].rsvp_id, guestName: rows[0].guest_name, refCode: await refFor(weddingId, rows[0].rsvp_id) });
      }
      const phone = normPhone(req.query.phone);
      if (phone) {
        const rows = await supabaseRequest(`/rest/v1/guest_rsvps?wedding_id=eq.${weddingId}&phone=${phoneIn(phone)}&select=id,guest_name&order=created_at.desc&limit=1`, { service: true });
        if (!rows?.length) return sendJson(res, 404, { error: "No pass found for that phone number." });
        return sendJson(res, 200, { rsvpId: rows[0].id, guestName: rows[0].guest_name, refCode: await refFor(weddingId, rows[0].id) });
      }
      return sendJson(res, 400, { error: "Enter the email or phone number you used to RSVP, or your pass code." });
    }

    if (action === "verify-qr") {
      if (req.method === "GET") {
        const session = await requireAuth(req, res);
        if (!session) return;
        const code = String(req.query.code || "");
        if (!UUID.test(code)) return sendJson(res, 400, { error: "Invalid pass code." });
        try {
          const result = await rpc("get_guest_verification", { p_code: code }, { token: session.token });
          const guest = Array.isArray(result) ? result[0] : result;
          if (!guest?.rsvp_id) return sendJson(res, 404, { error: "Pass not found or wedding is unpublished." });
          return sendJson(res, 200, { guest });
        } catch (error) {
          if (error.status === 401 || /access denied|authentication required/i.test(error.message || "")) {
            return sendJson(res, 403, { error: "You do not have check-in access for this wedding." });
          }
          throw error;
        }
      }
      if (!methodOnly(req, res, "POST")) return;
      const session = await requireAuth(req, res);
      if (!session) return;
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const code = String(body.code || "");
      if (!UUID.test(code)) return sendJson(res, 400, { error: "Invalid pass code." });
      try {
        const result = await rpc("mark_guest_rsvp_checked_in", { p_code: code }, { token: session.token });
        const guest = Array.isArray(result) ? result[0] : result;
        if (!guest?.rsvp_id) return sendJson(res, 404, { error: "Guest not found." });
        return sendJson(res, 200, { checked_in: true, guest });
      } catch (error) {
        return sendJson(res, 400, { error: error.message || "Could not verify guest." });
      }
    }

    return sendJson(res, 404, { error: "Unknown action." });

  } catch (error) {
    console.error("guest endpoint failed", error.message);
    return sendJson(res, 503, { error: "This is temporarily unavailable. Please try again shortly." });
  }
}
