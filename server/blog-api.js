import { BLOG_ORIGIN, BLOG_UPDATED, blogArticles } from "./blog-content.js";
import { publishedJournalArticles } from "./journal-publisher.js";

async function allArticles() {
  try {
    const published = await publishedJournalArticles();
    return [...published, ...blogArticles];
  } catch {
    console.error("Published journal articles could not be loaded.");
    return [...blogArticles];
  }
}
const latestDate = articles => articles.reduce((day, article) => article.published > day ? article.published : day, BLOG_UPDATED);

const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]));
const send = (res, status, body, type = "application/json; charset=utf-8", cache = "public, s-maxage=21600, stale-while-revalidate=43200") => {
  res.statusCode = status;
  res.setHeader("Content-Type", type);
  res.setHeader("Cache-Control", cache);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.end(typeof body === "string" ? body : JSON.stringify(body));
};
const xml = value => String(value ?? "").replace(/[<>&'"]/g, c => ({
  "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;"
}[c]));
const articleUrl = article => `${BLOG_ORIGIN}/blog/${encodeURIComponent(article.slug)}`;
const prettyDate = value => new Date(`${value}T00:00:00Z`).toLocaleDateString("en-KE", {
  day: "numeric", month: "long", year: "numeric", timeZone: "UTC"
});

function articleMarkup(article, articles) {
  const title = esc(article.title);
  const description = esc(article.dek);
  const canonical = articleUrl(article);
  const sections = article.sections.map(section => `
    <section class="article-section">
      <h2>${esc(section.heading)}</h2>
      ${(section.paragraphs || []).map(paragraph => `<p>${esc(paragraph)}</p>`).join("")}
      ${section.bullets?.length ? `<ul>${section.bullets.map(item => `<li>${esc(item)}</li>`).join("")}</ul>` : ""}
    </section>`).join("");
  const related = article.related.map(slug => articles.find(item => item.slug === slug)).filter(Boolean);
  const structured = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "Article",
    headline: article.title,
    description: article.dek,
    datePublished: article.published,
    dateModified: article.published,
    author: { "@type": "Organization", name: "Join Our Wedding Editorial" },
    publisher: { "@type": "Organization", name: "Join Our Wedding", url: BLOG_ORIGIN },
    mainEntityOfPage: canonical,
    articleSection: article.category,
    keywords: article.tags.join(", ")
  }).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en-KE">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#203a31">
  <meta name="description" content="${description}">
  <link rel="canonical" href="${canonical}">
  <link rel="alternate" type="application/rss+xml" title="Join Our Wedding Journal" href="${BLOG_ORIGIN}/blog-feed.xml">
  <meta property="og:type" content="article">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:url" content="${canonical}">
  <title>${title} | Join Our Wedding Journal</title>
  <link rel="icon" type="image/png" sizes="120x120" href="/assets/brand/icon-120.png">
  <link rel="stylesheet" href="/app-shell.css"><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/editorial.css"><link rel="stylesheet" href="/blog.css">
  <script type="application/ld+json">${structured}</script>
</head>
<body class="blog-page">
  <header class="blog-top"><a class="blog-brand" href="/" aria-label="Join Our Wedding home"><img src="/assets/brand/logo-320.jpg" alt="Join Our Wedding" width="80" height="69"></a><nav aria-label="Main navigation"><a href="/blog.html">Journal</a><a href="/#features">Fundraising features</a><a class="blog-top-cta" href="/signin.html">Create your page</a></nav></header>
  <main class="blog-article-wrap">
    <nav class="blog-crumbs" aria-label="Breadcrumb"><a href="/">Home</a><span aria-hidden="true">/</span><a href="/blog.html">Journal</a><span aria-hidden="true">/</span><span>${esc(article.category)}</span></nav>
    <article>
      <header class="article-head">
        <p class="blog-kicker">${esc(article.category)}</p>
        <h1>${title}</h1>
        <p class="article-dek">${description}</p>
        <p class="article-byline">Join Our Wedding Editorial <span aria-hidden="true">·</span> <time datetime="${esc(article.published)}">${esc(prettyDate(article.published))}</time> <span aria-hidden="true">·</span> ${Number(article.minutes)} min read</p>
      </header>
      <div class="article-body">${sections}</div>
      <aside class="article-cta"><p>A beautiful wedding, planned in a way that works for you.</p><a class="blog-button" href="${esc(article.ctaHref)}">${esc(article.cta)}</a></aside>
      <section class="related-guides"><h2>Keep planning</h2><div class="related-grid">${related.map(item => `<a href="/blog/${esc(item.slug)}"><span>${esc(item.category)}</span><strong>${esc(item.title)}</strong></a>`).join("")}</div></section>
    </article>
  </main>
  <footer class="blog-footer"><a href="/blog.html">More from the Wedding Journal</a><span>Join Our Wedding · Made for celebrations that feel like you.</span></footer>
</body>
</html>`;
}

function blogFeed(articles) {
  const newest = [...articles].sort((a, b) => b.published.localeCompare(a.published));
  const items = newest.map(article => `<item>
    <title>${xml(article.title)}</title><link>${xml(articleUrl(article))}</link>
    <guid isPermaLink="true">${xml(articleUrl(article))}</guid>
    <description>${xml(article.dek)}</description>
    <pubDate>${new Date(`${article.published}T12:00:00Z`).toUTCString()}</pubDate>
    <category>${xml(article.category)}</category>
  </item>`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
  <title>Join Our Wedding Journal</title><link>${BLOG_ORIGIN}/blog.html</link>
  <description>Practical wedding planning, fundraising, guest experience, and celebrations across Kenya and East Africa.</description>
  <language>en-ke</language><lastBuildDate>${new Date(`${latestDate(articles)}T12:00:00Z`).toUTCString()}</lastBuildDate>
  ${items}
</channel></rss>`;
}

function blogSitemap(articles) {
  const urls = [
    { loc: `${BLOG_ORIGIN}/`, date: latestDate(articles), priority: "1.0" },
    { loc: `${BLOG_ORIGIN}/blog.html`, date: BLOG_UPDATED, priority: "0.9" },
    ...articles.map(article => ({ loc: articleUrl(article), date: article.published, priority: "0.7" }))
  ].map(item => `<url><loc>${xml(item.loc)}</loc><lastmod>${item.date}</lastmod><changefreq>monthly</changefreq><priority>${item.priority}</priority></url>`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>`;
}

function decodeXml(value) {
  return String(value || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, entity) => {
      const key = entity.toLowerCase();
      if (key === "amp") return "&";
      if (key === "lt") return "<";
      if (key === "gt") return ">";
      if (key === "quot") return '"';
      if (key === "apos") return "'";
      const n = key.startsWith("#x") ? parseInt(key.slice(2), 16) : parseInt(key.slice(1), 10);
      try { return Number.isFinite(n) ? String.fromCodePoint(n) : ""; } catch { return ""; }
    }).replace(/\s+/g, " ").trim();
}
const field = (item, name) => {
  const match = item.match(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, "i"));
  return match ? decodeXml(match[1]) : "";
};

async function trendingReads() {
  const query = '"wedding" (Kenya OR "East Africa" OR Africa)';
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-KE&gl=KE&ceid=KE%3Aen`;
  const response = await fetch(url, {
    headers: { Accept: "application/rss+xml, application/xml, text/xml;q=0.9", "User-Agent": "JoinOurWeddingJournal/1.0" },
    signal: AbortSignal.timeout(7000)
  });
  if (!response.ok) throw new Error(`RSS feed returned ${response.status}`);
  const body = await response.text();
  const entries = [...body.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].map(([, item]) => {
    const title = field(item, "title");
    const link = field(item, "link");
    const source = field(item, "source") || "Publisher";
    const date = field(item, "pubDate");
    if (!title || !/^https:\/\//i.test(link) || !/wedding|bridal|marriage|nuptial/i.test(title)) return null;
    const timestamp = Date.parse(date);
    return { title, link, source, publishedAt: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null };
  }).filter(Boolean);
  const seen = new Set();
  return entries.filter(entry => {
    const key = entry.title.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 8);
}

export async function handleBlogAction(req, res, requestedAction) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return send(res, 405, { error: "Method not allowed." }, "application/json; charset=utf-8", "no-store");
  }
  const action = String(requestedAction || "").replace(/^journal-/, "");
  if (action === "article") {
    const articles = await allArticles();
    const article = articles.find(item => item.slug === req.query?.slug);
    if (!article) return send(res, 404, "Article not found.", "text/plain; charset=utf-8", "public, max-age=60");
    return send(res, 200, articleMarkup(article, articles), "text/html; charset=utf-8");
  }
  if (action === "feed") return send(res, 200, blogFeed(await allArticles()), "application/rss+xml; charset=utf-8");
  if (action === "sitemap") return send(res, 200, blogSitemap(await allArticles()), "application/xml; charset=utf-8");
  if (action === "list") {
    const articles = (await allArticles()).map(({ sections, ...article }) => ({ ...article, url: `/blog/${article.slug}` }));
    return send(res, 200, { articles }, "application/json; charset=utf-8", "no-store");
  }
  if (action === "trending") {
    try {
      return send(res, 200, { reads: await trendingReads(), refreshedAt: new Date().toISOString(), source: "Google News RSS" });
    } catch (error) {
      console.error("wedding journal RSS refresh failed", error.message);
      return send(res, 200, { reads: [], refreshedAt: new Date().toISOString(), source: "Google News RSS", unavailable: true },
        "application/json; charset=utf-8", "public, s-maxage=900, stale-while-revalidate=3600");
    }
  }
  return send(res, 404, { error: "Unknown journal action." }, "application/json; charset=utf-8", "no-store");
}
