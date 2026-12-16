/* Canonical Join Our Wedding addresses: wedding sites live at https://<slug>.joinourwedding.site/,
   the platform (sign-in, dashboard, account) lives on https://joinourwedding.site/. */
(function (root) {
  "use strict";
  var BASE = "joinourwedding.site";
  var ROOT_ORIGIN = "https://" + BASE;
  var RESERVED = ["www", "api", "app", "admin", "owner", "auth", "login", "signin", "signup", "account", "dashboard",
    "mail", "email", "smtp", "static", "cdn", "assets", "status", "docs", "help", "support", "blog",
    "billing", "pay", "payments", "checkout", "webhooks", "staging", "preview", "dev", "test", "demo-admin"];
  var LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/;

  function isSubdomainSlug(slug) {
    slug = String(slug || "");
    return /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/.test(slug) && RESERVED.indexOf(slug) < 0;
  }
  function slugFromHost(host) {
    host = String(host == null ? root.location.hostname : host).toLowerCase();
    if (host.slice(-(BASE.length + 1)) !== "." + BASE) return "";
    var label = host.slice(0, -(BASE.length + 1));
    return label.indexOf(".") < 0 && isSubdomainSlug(label) ? label : "";
  }
  function onWeddingHost() { return Boolean(slugFromHost()); }
  function suggestSlug(names) {
    var slug = String(names || "").trim().toLowerCase().replace(/&/g, " and ")
      .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 56).replace(/-+$/g, "");
    if (!slug) return "";
    if (RESERVED.includes(slug) || ["guest", "demo", "form-diagnostics", "index", "showcase-wedding", "ladyandgent"].includes(slug)) slug += "-wedding";
    return slug.padEnd(3, "x");
  }
  function currentSlug() {
    return (new URLSearchParams(root.location.search).get("slug") || slugFromHost() || "").toLowerCase();
  }
  // Local development keeps same-origin /guest.html links so the local server is exercised.
  function weddingUrl(slug, params, opts) {
    slug = String(slug || "").toLowerCase();
    var hostname = (opts && opts.hostname) || root.location.hostname;
    var url;
    if (isSubdomainSlug(slug) && !LOCAL.test(hostname)) url = new URL("https://" + slug + "." + BASE + "/");
    else { url = new URL("/guest.html", (opts && opts.origin) || root.location.origin); url.searchParams.set("slug", slug); }
    Object.keys(params || {}).forEach(function (k) { if (params[k]) url.searchParams.set(k, params[k]); });
    return url.toString();
  }
  // Account/OAuth pages always live on the platform root so tokens never live on a wedding subdomain.
  function platformUrl(path) {
    path = path || "/";
    if (!onWeddingHost()) return path;
    var destination = new URL(path, ROOT_ORIGIN);
    if (destination.origin !== ROOT_ORIGIN) return ROOT_ORIGIN + "/";
    var source = new URLSearchParams(root.location.search);
    var referralCode = source.get("cf") || source.get("client_ref");
    if (referralCode) {
      if (destination.pathname === "/dashboard.html" &&
          !destination.searchParams.has("cf") && !destination.searchParams.has("client_ref")) {
        destination.searchParams.set("cf", referralCode);
      } else if (destination.pathname === "/signin.html") {
        var next = new URL(destination.searchParams.get("next") || "/dashboard.html", ROOT_ORIGIN);
        if (next.origin === ROOT_ORIGIN && next.pathname === "/dashboard.html" &&
            !next.searchParams.has("cf") && !next.searchParams.has("client_ref")) {
          next.searchParams.set("cf", referralCode);
          destination.searchParams.set("next", next.pathname + next.search + next.hash);
        }
      }
    }
    return destination.toString();
  }
  root.WSSite = {
    BASE: BASE, ROOT_ORIGIN: ROOT_ORIGIN, BRAND: "Join Our Wedding",
    isSubdomainSlug: isSubdomainSlug, slugFromHost: slugFromHost, onWeddingHost: onWeddingHost,
    currentSlug: currentSlug, weddingUrl: weddingUrl, platformUrl: platformUrl, suggestSlug: suggestSlug
  };
  if (onWeddingHost()) {
    document.addEventListener("DOMContentLoaded", function () {
      document.querySelectorAll("a[data-platform-link]").forEach(function (a) {
        a.href = platformUrl(a.getAttribute("href"));
      });
    });
  }
})(window);
