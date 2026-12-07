// Build-time SEO generator.
// Fetches the live category list, prerenders real static HTML:
//   /category/<slug>/  — top listings per category (unique metadata, JSON-LD ItemList)
//   /category/         — index hub linking every category
//   /watch/<id>/       — detail page per unique listing (OG tags, JSON-LD VideoObject)
// Plus a fresh sitemap.xml (home + static + categories + watch pages) and robots.txt.
// Usage: node scripts/generate-seo.mjs   (runs after `vite build`)

import { mkdir, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FALLBACK_CATEGORIES as CONTENT_FALLBACK_CATEGORIES, SITE, groupTopicsByLetter } from "../src/content.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const BASE = SITE.baseUrl;
const API = "https://www.eporner.com/api/v2";

// Excluded from generated crawlable pages (age-ambiguous term, even though 18+ only).
const EXCLUDE_SLUGS = new Set(["teens", "teen"]);
// Offline-safe keyword hubs used when the provider category endpoint is unavailable.
// Shared with the app (src/content.js); these are search topics, not a claim that
// the API returned a verified category taxonomy.
const FALLBACK_CATEGORIES = CONTENT_FALLBACK_CATEGORIES.map((c) => ({
  id: c.id,
  slug: c.slug || String(c.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
  name: c.name,
}));

const esc = (s = "") =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

// JSON safe to embed inside <script type="application/ld+json">
const ld = (obj) => JSON.stringify(obj).replace(/</g, "\\u003c");

const compact = (n = 0) =>
  Intl.NumberFormat("en", { notation: Number(n) >= 10000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(Number(n) || 0);

const isoDuration = (sec = 0) => {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `PT${Math.floor(s / 3600) ? `${Math.floor(s / 3600)}H` : ""}${Math.floor((s % 3600) / 60)}M${s % 60}S`;
};

async function api(pathname, params = {}) {
  const qs = new URLSearchParams({ format: "json", ...params });
  const res = await fetch(`${API}${pathname}?${qs}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`API ${pathname} -> HTTP ${res.status}`);
  return res.json();
}

const shell = ({ title, description, canonical, image, body }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="rating" content="adult">
<meta name="robots" content="index,follow">
<meta name="theme-color" content="#111016">
<link rel="canonical" href="${esc(canonical)}">
<meta property="og:type" content="video.other">
<meta property="og:site_name" content="AfterDark">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(canonical)}">
${image ? `<meta property="og:image" content="${esc(image)}">` : `<meta property="og:image" content="${BASE}/og-cover.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">`}
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>
:root{color-scheme:dark;--bg:#111016;--panel:#1a1820;--line:#34303a;--text:#f4eff5;--muted:#aaa3b0;--accent:#ef4b75}
*{box-sizing:border-box;margin:0}
body{background:var(--bg);color:var(--text);font:15px/1.7 Inter,system-ui,sans-serif;padding:0 18px}
a{color:#f28aa4;text-decoration:none}
header.site,footer.site,main.wrap{width:min(1200px,100%);margin:0 auto}
header.site{display:flex;justify-content:space-between;align-items:center;gap:16px;padding:20px 0;border-bottom:1px solid var(--line);flex-wrap:wrap}
.brand{font-weight:800;letter-spacing:.06em;color:#fff}.brand span{color:var(--accent)}
nav.crumbs a{color:var(--muted);font-size:13px}
main.wrap{padding:28px 0 56px}
.eyebrow{font-size:11px;letter-spacing:.18em;font-weight:700;color:var(--accent);text-transform:uppercase}
h1{font-size:clamp(24px,4vw,38px);letter-spacing:-.02em;margin:8px 0 6px}
.sub{color:var(--muted);max-width:680px;margin:0 0 14px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:18px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;overflow:hidden;color:var(--text)}
.card img{width:100%;aspect-ratio:16/9;object-fit:cover;background:#0c0b10;display:block}
.card .body{padding:10px 12px 12px}
.card h2{font-size:13px;font-weight:600;line-height:1.4;height:2.8em;overflow:hidden}
.card small{color:var(--muted);font-size:11px;display:block;margin-top:6px}
.card:hover{border-color:#4a4050}
.pill{display:inline-block;font-size:10px;border:1px solid var(--line);border-radius:999px;padding:2px 8px;color:var(--muted)}
.notice{border:1px solid #513044;background:#241b23;color:#f3c6d2;border-radius:10px;padding:12px 14px;font-size:12px;margin:18px 0}
.cat-index{display:flex;flex-wrap:wrap;gap:10px;margin-top:14px}
.cat-index a{border:1px solid var(--line);border-radius:999px;padding:8px 14px;color:#e8dce4;font-size:13px}
.cat-index a:hover{border-color:var(--accent);color:#fff}
.jump-bar{display:flex;flex-wrap:wrap;gap:6px;margin:20px 0 8px}
.jump-bar a{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--line);border-radius:7px;padding:6px 9px;color:#e8dce4;font-size:12px;font-weight:700}
.jump-bar a small{color:var(--muted);font-weight:400;font-size:10px}
.jump-bar a:hover{border-color:var(--accent);color:#fff}
.letter-group{margin-top:30px;scroll-margin-top:18px}
.letter-heading{display:flex;align-items:baseline;gap:10px;font-size:26px;letter-spacing:-.02em;border-bottom:1px solid var(--line);padding-bottom:7px}
.letter-heading span{font-size:11px;font-weight:400;color:var(--muted);letter-spacing:0}
.topic-list{list-style:none;display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:8px;margin:14px 0 0;padding:0}
.topic-list a{display:flex;flex-direction:column;gap:2px;padding:9px 11px;border:1px solid var(--line);border-radius:8px;background:var(--panel)}
.topic-list a:hover{border-color:var(--accent)}
.topic-list strong{font-size:13px;color:#f0ecf3;font-weight:600}
.topic-list small{color:var(--muted);font-size:10px}
.player-frame{width:100%;aspect-ratio:16/9;background:#050507;border:1px solid var(--line);border-radius:12px;overflow:hidden;margin:14px 0}
.player-frame iframe{width:100%;height:100%;border:0}
.meta-row{display:flex;gap:16px;flex-wrap:wrap;color:var(--muted);font-size:13px;margin:10px 0 4px}
.kw{display:flex;flex-wrap:wrap;gap:7px;margin-top:10px}
.kw a{display:inline-block;padding:6px 9px;background:#211e27;border:1px solid var(--line);border-radius:6px;color:#c9c3ce;font-size:11px}
.kw a:hover{border-color:var(--accent);color:#fff}
a.pill{cursor:pointer;transition:border-color .15s ease,color .15s ease}
a.pill:hover{border-color:var(--accent);color:#fff}
footer.site{border-top:1px solid var(--line);padding:18px 0 30px;color:var(--muted);font-size:12px;display:flex;gap:18px;flex-wrap:wrap}
</style>
</head>
<body>
<header class="site">
  <a class="brand" href="/">AFTER<span>DARK</span></a>
  <nav class="crumbs"><a href="/">Discover</a> · <a href="/category/">All topics</a></nav>
</header>
${body}
<footer class="site">
  <span>AfterDark · 18+ adults only</span>
  <a href="/about.html">About</a><a href="/privacy.html">Privacy</a><a href="/terms.html">Terms</a><a href="/contact.html">Contact</a><a href="/report.html">Report content</a>
</footer>
</body>
</html>`;

const videoCard = (v) => {
  const thumb = v.default_thumb?.src || "";
  return `<a class="card" href="/watch/${esc(v.id)}/">
  ${thumb ? `<img src="${esc(thumb)}" alt="${esc(v.title || "")}" loading="lazy">` : `<div class="body">No thumbnail</div>`}
  <div class="body"><h2>${esc(v.title || "Untitled")}</h2><small>${compact(v.views)} views · <span class="pill">${esc(v.length_min || "—")}</span></small></div>
</a>`;
};

const watchUrl = (id) => `${BASE}/watch/${id}/`;

async function mapConcurrent(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  }));
  return out;
}

async function main() {
  console.log("SEO: fetching categories…");
  let categories;
  let providerAvailable = true;
  try {
    const catData = await api("/categories/");
    // The provider does not always return a slug; derive one so the hub page and
    // the /category/<slug>/ URL still line up.
    categories = (catData.categories || [])
      .filter((c) => c && c.name)
      .map((c) => ({
        name: c.name,
        slug: String(c.slug || c.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
      }))
      .filter((c) => c.slug && !EXCLUDE_SLUGS.has(c.slug));
  } catch (err) {
    providerAvailable = false;
    categories = FALLBACK_CATEGORIES;
    console.warn(`SEO: category API unavailable (${err.message}); using ${categories.length} offline keyword hubs and skipping live listing fetches.`);
  }
  const seenSlugs = new Set();
  categories = categories.filter((c) => (seenSlugs.has(c.slug) ? false : seenSlugs.add(c.slug)));
  console.log(`SEO: ${categories.length} categories (excluded: ${[...EXCLUDE_SLUGS].join(", ")})`);

  const catDir = path.join(DIST, "category");
  const watchDir = path.join(DIST, "watch");
  await rm(catDir, { recursive: true, force: true });
  await rm(watchDir, { recursive: true, force: true });
  await mkdir(catDir, { recursive: true });
  await mkdir(watchDir, { recursive: true });

  // 1) fetch top listings per category, dedup globally
  const videoIndex = new Map(); // id -> { video, cats: Set<slug> }
  const catNames = new Map(categories.map((c) => [c.slug, c.name])); // slug -> display name
  const byCategory = new Map(); // slug -> videos[]
  await mapConcurrent(categories, 4, async (cat) => {
    let videos = [];
    if (!providerAvailable) {
      byCategory.set(cat.slug, videos);
      return;
    }
    try {
      const d = await api("/video/search/", {
        query: cat.name, page: "1", per_page: "12",
        order: "most-popular", thumbsize: "big", thumbs: "default",
      });
      videos = (d.videos || []).filter((v) => v && v.id && /^[A-Za-z0-9]{11}$/.test(v.id));
    } catch (err) {
      console.warn(`SEO: listing fetch failed for ${cat.slug}: ${err.message}`);
    }
    byCategory.set(cat.slug, videos);
    for (const v of videos) {
      if (!videoIndex.has(v.id)) videoIndex.set(v.id, { video: v, cats: new Set() });
      videoIndex.get(v.id).cats.add(cat.slug);
    }
    console.log(`SEO: fetched ${videos.length} listings for ${cat.slug}`);
  });
  console.log(`SEO: ${videoIndex.size} unique videos to prerender`);

  // 2) prerender /watch/<id>/ detail pages
  let watchWritten = 0;
  await mapConcurrent([...videoIndex.values()], 8, async ({ video: v, cats }) => {
    const canonical = watchUrl(v.id);
    const title = `${v.title || "Untitled"} — AfterDark`;
    const kw = String(v.keywords || "").split(",").map((s) => s.trim()).filter(Boolean);
    const description = `${v.title || "Listing"}. ${compact(v.views)} views${v.length_min ? ` · ${v.length_min}` : ""}. Adults only, 18+.`.slice(0, 190);
    const uploadDate = String(v.added || "").slice(0, 10) || undefined;
    const catLinks = [...cats].map((s) => `<a class="pill" href="/category/${esc(s)}/">${esc(s)}</a>`).join(" ");
    const videoLd = {
      "@context": "https://schema.org",
      "@type": "VideoObject",
      name: v.title || "Untitled",
      description,
      thumbnailUrl: v.default_thumb?.src ? [v.default_thumb.src] : undefined,
      uploadDate,
      duration: v.length_sec ? isoDuration(v.length_sec) : undefined,
      embedUrl: v.embed,
      url: canonical,
      ...(v.views ? { interactionStats: { "@type": "InteractionCounter", interactionType: { "@type": "WatchAction" }, userInteractionCount: Number(v.views) } } : {}),
    };
    const html = shell({
      title, description, canonical,
      image: v.default_thumb?.src,
      body: `<main class="wrap">
<p><a href="/">← Back to discover</a></p>
${v.embed ? `<div class="player-frame"><iframe src="${esc(v.embed)}" title="${esc(v.title || "Video player")}" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin" loading="lazy"></iframe></div>` : ""}
<h1>${esc(v.title || "Untitled")}</h1>
<div class="meta-row">
  <span>${compact(v.views)} views</span>
  <span>Rated ${esc(v.rate || "—")} / 5</span>
  <span>${esc(v.length_min || "—")}</span>
  ${uploadDate ? `<span>Added ${esc(uploadDate)}</span>` : ""}
</div>
<div class="notice">18+ adults only. Title, thumbnail and player are supplied by a third-party provider through its public API. If something is mislabelled or broken, use the <a href="/report.html">report page</a>.</div>
<div class="kw">${kw.slice(0, 12).map((k) => `<a rel="nofollow" href="/?q=${encodeURIComponent(k)}">${esc(k)}</a>`).join("")}</div>
<h2 style="margin:22px 0 8px;font-size:15px">Appears in</h2>
<div class="meta-row">${catLinks || '<span class="pill">catalogue</span>'}</div>
<p style="margin-top:18px"><a href="${esc(v.url || "#")}" rel="noreferrer nofollow">Open source listing ↗</a></p>
<script type="application/ld+json">${ld(videoLd)}</script>
</main>`,
    });
    const dir = path.join(watchDir, v.id);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "index.html"), html);
    watchWritten += 1;
  });
  console.log(`SEO: wrote ${watchWritten} /watch/<id>/ pages`);

  // 3) prerender /category/<slug>/ pages (linking to /watch/<id>/)
  const generated = [];
  for (const cat of categories) {
    const videos = byCategory.get(cat.slug) || [];
    const canonical = `${BASE}/category/${cat.slug}/`;
    const title = `${cat.name} Videos — AfterDark`;
    const description = `Browse ${cat.name} listings on AfterDark: the provider's most-watched results for that topic, refreshed at build time. Adults only, 18+.`;
    const itemList = {
      "@context": "https://schema.org",
      "@type": "ItemList",
      name: `${cat.name} videos`,
      url: canonical,
      numberOfItems: videos.length,
      itemListElement: videos.map((v, i) => ({
        "@type": "ListItem", position: i + 1, url: watchUrl(v.id), name: v.title || "Untitled",
      })),
    };
    const html = shell({
      title, description, canonical,
      body: `<main class="wrap">
<span class="eyebrow">Topic hub</span>
<h1>${esc(cat.name)} listings</h1>
<p class="sub">${videos.length} listings matched by the topic keyword “${esc(cat.name)}”, ordered by the provider's popularity figures when this page was last built. Each card opens a detail page on AfterDark with the player, running time and related topics; the underlying file stays with the original publisher.</p>
<p class="sub">Topic hubs are rebuilt on every deployment, so the set rotates as new listings are added upstream. Prefer something else? <a href="/">Search the full catalogue</a> or <a href="/category/">browse every topic</a>.</p>
<div class="notice">18+ adults only. Third-party metadata and thumbnails; listings may be mismatched, mislabeled or low quality. For concerns use the <a href="/report.html">report page</a>. <a href="/">Search the full catalogue →</a></div>
<div class="grid">${videos.map(videoCard).join("\n") || "<p>No listings available right now.</p>"}</div>
<script type="application/ld+json">${ld(itemList)}</script>
</main>`,
    });
    const dir = path.join(catDir, cat.slug);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "index.html"), html);
    generated.push({ slug: cat.slug, name: cat.name });
  }

  // 4) /category/ index hub — a real directory: a jump bar, letter sections,
  //    counts, and a short description per topic so the page is more than links.
  const groups = groupTopicsByLetter(generated);
  const totalTopics = generated.length;
  const counts = new Map(generated.map((g) => [g.slug, (byCategory.get(g.slug) || []).length]));

  const jumpBar = groups
    .map(([letter, items]) => `<a href="#letter-${letter}">${esc(letter)}<small>${items.length}</small></a>`)
    .join("");

  const sections = groups.map(([letter, items]) => `<section class="letter-group" id="letter-${letter}">
  <h2 class="letter-heading">${esc(letter)}<span>${items.length} topic${items.length === 1 ? "" : "s"}</span></h2>
  <ul class="topic-list">
    ${items.map((g) => {
      const count = counts.get(g.slug) || 0;
      return `<li><a href="/category/${esc(g.slug)}/"><strong>${esc(g.name)}</strong><small>${count ? `${count} listing${count === 1 ? "" : "s"} at build time` : "topic hub"}</small></a></li>`;
    }).join("\n    ")}
  </ul>
</section>`).join("\n");

  const hubCopy = [
    "AfterDark groups the catalogue into topic hubs. A hub is a saved search: it collects the listings the data provider returns for that keyword, ordered by the provider's own popularity figures, and it is rebuilt on every deployment. Browse it like a shelf rather than a curated collection — the contents rotate as new listings appear upstream.",
    "Pick a topic below to see its most-watched listings, or use the search box on the home page for anything that is not listed. Every listing opens a detail page here with the player, running time and related topics; the underlying file always stays with the original publisher.",
    "These are keyword matches, not a verified category taxonomy: a listing can appear under several topics, and a topic can be thin on a given day. Pages exclude keywords that would suggest minors, and every listing must involve consenting adults. If something is mislabelled, use the report page.",
  ];

  const indexHtml = shell({
    title: `All Topics — ${totalTopics} Categories A–Z — AfterDark`,
    description: `Browse all ${totalTopics} AfterDark topic hubs A–Z, from Amateur to Yoga. Each hub lists the provider's most-watched listings for that keyword. Adults only, 18+.`,
    canonical: `${BASE}/category/`,
    body: `<main class="wrap">
<span class="eyebrow">Index</span>
<h1>All topics</h1>
<p class="sub"><strong>${totalTopics} topic hubs</strong>, A–Z. Each one is a saved keyword search over the catalogue, rebuilt with every deployment.</p>
<nav class="jump-bar" aria-label="Jump to letter">${jumpBar}</nav>
<div class="notice">18+ adults only. Topics are keyword matches supplied by a third-party provider, not a curated or verified category feed. <a href="/report.html">Report content</a> · <a href="/">Search the full catalogue →</a></div>
${hubCopy.map((p) => `<p class="sub">${esc(p)}</p>`).join("\n")}
${sections}
<p class="sub" style="margin-top:26px">Not seeing what you want? <a href="/">Search the catalogue</a> instead — the search covers every listing the provider returns, not just these hubs.</p>
<script type="application/ld+json">${ld({
  "@context": "https://schema.org",
  "@type": "CollectionPage",
  name: "All topics on AfterDark",
  description: `Index of ${totalTopics} topic hubs.`,
  url: `${BASE}/category/`,
  hasPart: generated.map((g) => ({
    "@type": "CollectionPage",
    name: `${g.name} listings`,
    url: `${BASE}/category/${g.slug}/`,
  })),
})}</script>
</main>`,
  });
  await writeFile(path.join(catDir, "index.html"), indexHtml);

  // 5) sitemap.xml — static + categories + watch pages
  const today = new Date().toISOString().slice(0, 10);
  const staticPages = ["/", "/about.html", "/privacy.html", "/terms.html", "/contact.html", "/report.html", "/category/"];
  const urls = [
    ...staticPages.map((p) => ({ loc: `${BASE}${p}`, priority: p === "/" ? "1.0" : "0.5", freq: "monthly" })),
    ...generated.map((g) => ({ loc: `${BASE}/category/${g.slug}/`, priority: "0.7", freq: "weekly" })),
    ...[...videoIndex.keys()].map((id) => ({ loc: watchUrl(id), priority: "0.6", freq: "monthly" })),
  ];
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls
    .map((u) => `  <url><loc>${esc(u.loc)}</loc><lastmod>${today}</lastmod><changefreq>${u.freq}</changefreq><priority>${u.priority}</priority></url>`)
    .join("\n")}\n</urlset>\n`;
  await writeFile(path.join(DIST, "sitemap.xml"), sitemap);

  // 6) robots.txt
  await writeFile(path.join(DIST, "robots.txt"),
    `User-agent: *\nAllow: /\nSitemap: ${BASE}/sitemap.xml\n`);

  console.log(`SEO: done — ${generated.length} category pages, ${watchWritten} watch pages, sitemap.xml (${urls.length} URLs) and robots.txt written to dist/`);
}

main().catch((err) => {
  console.error(`SEO: generator failed (build kept): ${err.message}`);
  process.exitCode = 0; // don't fail the whole deploy if the API is down
});
