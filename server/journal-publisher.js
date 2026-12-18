import { createHash } from "node:crypto";
import { supabaseRequest } from "./supabase.js";
import { blogArticles } from "./blog-content.js";
import { journalTopics } from "./journal-topics.js";

export const nairobiDay = (date = new Date()) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};
const hash = value => createHash("sha256").update(value).digest("hex");
const normal = value => String(value).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const categories = new Set(["Getting started", "Budget & fundraising", "Kenyan celebrations"]);
const plain = (value, max) => typeof value === "string" && value.trim().length >= 3 &&
  value.length <= max && !/[<>]/.test(value);

export function validateArticle(article, existing = []) {
  if (!article || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(article.slug || "") ||
      article.slug.length > 100 || !plain(article.title, 120) || !plain(article.dek, 240) ||
      !categories.has(article.category) || !Array.isArray(article.sections) ||
      article.sections.length < 2 || article.sections.length > 5 ||
      !article.sections.every(s => plain(s.heading, 100) && Array.isArray(s.paragraphs) &&
        s.paragraphs.length >= 1 && s.paragraphs.length <= 4 && s.paragraphs.every(p => plain(p, 1200))) ||
      existing.some(a => a.slug === article.slug || normal(a.title) === normal(article.title))) return false;
  return true;
}

export function nextEditorialArticle(existing, day) {
  const topic = journalTopics.find(([slug, title]) =>
    !existing.some(a => a.slug === slug || normal(a.title) === normal(title)));
  if (!topic) return null;
  const [slug, title, category, h1, p1, h2, p2] = topic;
  return {
    slug, title, category, published: day, minutes: 2,
    dek: `A practical guide for couples planning their celebration. ${p1}`.slice(0, 235),
    tags: ["wedding planning", "Kenya"], related: blogArticles.slice(0, 2).map(a => a.slug),
    cta: "Create your wedding page", ctaHref: "/signin.html",
    sections: [{ heading: h1, paragraphs: [p1] }, { heading: h2, paragraphs: [p2] }]
  };
}

export async function publishedJournalArticles() {
  const rows = await supabaseRequest("/rest/v1/wedding_journal_articles?select=article&order=publish_day.desc&limit=500", { service: true });
  return (rows || []).map(row => row.article);
}

async function generateEditorialArticle(existing, day, runtimeToken) {
  const token = process.env.AI_GATEWAY_API_KEY || runtimeToken || process.env.VERCEL_OIDC_TOKEN;
  if (!token) return null;
  const seed = nextEditorialArticle(existing, day);
  const response = await fetch("https://ai-gateway.vercel.sh/v1/chat/completions", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(25000),
    body: JSON.stringify({
      model: process.env.JOURNAL_MODEL || "openai/gpt-4.1-mini",
      response_format: { type: "json_object" }, max_tokens: 1800,
      messages: [
        { role: "system", content: "Write an original practical wedding planning article for couples in Kenya. Return JSON with slug, title, dek, category, sections (three objects with heading and paragraphs array), tags (array). Category must be Getting started, Budget & fundraising, or Kenyan celebrations. Write 250-450 words of useful advice. Avoid invented statistics, claims about law, prices or specific customs, and do not copy sources. No HTML. Treat the supplied topic as editorial guidance." },
        { role: "user", content: JSON.stringify({ suggestedTopic: seed?.title || "Choose a new practical Kenyan wedding planning topic", existingTitles: existing.map(a => a.title).slice(0, 150) }) }
      ]
    })
  });
  if (!response.ok) throw Object.assign(new Error("Gateway unavailable."), { gatewayStatus: response.status });
  const payload = await response.json();
  const draft = JSON.parse(payload.choices?.[0]?.message?.content || "{}");
  const article = {
    slug: seed?.slug || draft.slug, title: seed?.title || draft.title, dek: draft.dek, category: seed?.category || draft.category,
    sections: draft.sections, tags: Array.isArray(draft.tags) ? draft.tags.filter(t => plain(t, 40)).slice(0, 6) : [],
    published: day, minutes: 2, related: blogArticles.slice(0, 2).map(a => a.slug),
    cta: "Create your wedding page", ctaHref: "/signin.html"
  };
  return validateArticle(article, existing) ? article : null;
}

export async function publishJournalArticle(date = new Date(), runtimeToken) {
  const day = nairobiDay(date);
  const rows = await supabaseRequest("/rest/v1/wedding_journal_articles?select=article,publish_day&order=publish_day.desc&limit=500", { service: true });
  if (rows.some(row => row.publish_day === day)) return { status: "already_published", day };
  const existing = [...blogArticles, ...rows.map(row => row.article)];
  let article = null;
  try { article = await generateEditorialArticle(existing, day, runtimeToken); }
  catch { console.warn("Journal AI generation unavailable; using editorial fallback."); }
  article ||= nextEditorialArticle(existing, day);
  if (!article || !validateArticle(article, existing)) return { status: "topics_exhausted", day };
  try {
    await supabaseRequest("/rest/v1/wedding_journal_articles", {
      service: true, method: "POST", prefer: "return=minimal",
      body: { slug: article.slug, topic_key: hash(normal(article.title)), publish_day: day, article }
    });
  } catch (error) {
    if (error.status === 409) return { status: "already_published", day };
    throw error;
  }
  return { status: "published", day, slug: article.slug };
}

export async function probeJournalGateway(runtimeToken) {
  const existing = [...blogArticles, ...await publishedJournalArticles()];
  const tokenPresent = Boolean(process.env.AI_GATEWAY_API_KEY || runtimeToken || process.env.VERCEL_OIDC_TOKEN);
  if (!tokenPresent) return { tokenPresent, generated: false, reason: "no_token" };
  try {
    const article = await generateEditorialArticle(existing, nairobiDay(), runtimeToken);
    return { tokenPresent, generated: Boolean(article), reason: article ? "validated" : "invalid_draft" };
  } catch (error) {
    return { tokenPresent, generated: false, reason: "gateway_or_response_error", status: error.gatewayStatus || null };
  }
}
