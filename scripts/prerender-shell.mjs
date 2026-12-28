// Build-time HTML prerenderer for the site shell and homepage.
// Vite emits a bare <div id="root"></div> shell; this script replaces that body
// with real markup — header, editorial copy, FAQ, topic links and a static
// listing grid read directly from the stored archive (videos-data branch;
// when the archive is unreadable the grid falls back to topic cards) — so
// the served HTML has content before any
// JavaScript runs. React replaces it on mount (React 18 createRoot renders over
// the same node), and the app reuses the identical markup as its fallback.
//
// Also writes the homepage JSON-LD, refreshes sitemap/robots, and normalises the
// static pages' canonical URLs. Runs after generate-seo.mjs.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  SITE, EDITORIAL,
  FALLBACK_CATEGORIES, formatCount, formatListingDate, listingImageAlt, filterSafeTopics,
} from "../src/content.js";
import { COLLECTIONS } from "../src/collections.js";
import { SORTS } from "../src/sorts.js";
import { ensureVerificationTags } from "./lib/verification.mjs";
import {
  appendSitemapUrls, ensureAdultRating, hasTemplatePlaceholders, isIndexableStaticPage,
  removeSitemapUrls, setRobotsMeta,
} from "./lib/seo-policy.mjs";
import { collectThumbFiles, hostedThumbUrl } from "./lib/thumb.mjs";
import { hostedMediaUrl } from "./lib/media.mjs";

// Query-param links for the prerendered sidebar (the app handles these client-side).
const SORT_LINKS = SORTS;
import { shell, liveNav } from "./lib/page-shell.mjs";
import { watchPath } from "../src/watch-index.js";
import { LIVE_DIRECTORY, LIVE_ROOM } from "../src/live.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Overridable so the prerenderer can be exercised against a fixture build.
const DIST = process.env.AFTERDARK_DIST || path.join(ROOT, "dist");
const BASE = SITE.baseUrl;

// Hosted thumbnails staged by generate-seo.mjs into dist/thumbs/ (from the
// videos-data checkout the deploy workflow provides). Collected in main()
// before any archive row is mapped; rows without a staged copy keep their
// provider thumbnail URL.
let hostedThumbSet = new Set();
const hostedThumbSrc = (row) => hostedThumbUrl(row, hostedThumbSet, BASE);
// Listing id -> hosted thumbnail URL, filled while the homepage archive
// rows are mapped. Stored performer profiles carry their own listing
// copies without thumbFile, so profile cards resolve through this map.
const hostedThumbById = new Map();

// Hosted playback, same gate as generate-seo.mjs: archive rows marked
// mediaStatus "hosted" resolve against AFTERDARK_MEDIA_BASE; unset means
// embed-only everywhere (the pre-hosted behaviour).
const MEDIA_BASE = process.env.AFTERDARK_MEDIA_BASE || "";
const hostedMediaSrc = (row) => hostedMediaUrl(row, MEDIA_BASE);
// Listing id -> hosted media URL, for stored profile copies that carry
// no media fields of their own (same pattern as hostedThumbById).
const hostedMediaById = new Map();

const esc = (s = "") =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const ld = (obj) => JSON.stringify(obj).replace(/</g, "\\u003c");

const compact = (n = 0) =>
  Intl.NumberFormat("en", { notation: Number(n) >= 10000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(Number(n) || 0);

// BreadcrumbList JSON-LD for a chain of [name, url] crumbs. Answer engines
// read this to place a page in the site hierarchy when they cite it.
const breadcrumbScript = (crumbs) => `<script type="application/ld+json">${ld({
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: crumbs.map(([name, item], i) => ({ "@type": "ListItem", position: i + 1, name, item })),
})}</script>`;

const byPopularity = (a, b) => (b.views || 0) - (a.views || 0);

export function listingGridMarkup(listings, { heading = "Popular listings", note } = {}) {
  const cards = [...listings].sort(byPopularity).slice(0, 24).map((v) => `<article class="video-card">
        <a class="video-open" href="${esc(watchPath(v.id, v.title))}">
          <div class="thumb-wrap">${v.default_thumb?.src
            ? `<img src="${esc(v.default_thumb.src)}" alt="${esc(listingImageAlt(v))}" loading="lazy" decoding="async"/>`
            : `<div class="thumb-placeholder"></div>`}
            ${v.length_min ? `<span class="duration">${esc(v.length_min)}</span>` : ""}
          </div>
          <div class="video-info"><h3>${esc(v.title)}</h3>
            <div class="video-meta"><span>${compact(v.views)} views</span><span>${esc(v.rate || "—")}</span></div>
          </div>
        </a>
      </article>`).join("\n      ");

  return `<section class="prerender-block" id="starting-points">
      <div class="section-heading"><div>
        <p class="eyebrow">STARTING POINTS</p>
        <h2>${esc(heading)}</h2>
        <p class="subtle">${esc(note || "Popular listings from the stored catalogue, rebuilt at build time. Use the search box above for live results.")}</p>
      </div></div>
      <div class="video-grid">${cards}</div>
    </section>`;
}

// When no listings are available (stored archive empty or unreadable) the
// homepage still needs a visual grid to browse from, not just a row of chips.
export function topicCardsMarkup(topics) {
  const cards = topics.slice(0, 24).map((t) => {
    const href = t.slug ? `/category/${esc(t.slug)}/` : `/?q=${encodeURIComponent(t.name)}`;
    return `<a class="video-card topic-card" href="${href}">
          <h3>${esc(t.name)}</h3>
          <p>Most-watched ${esc(t.name.toLowerCase())} listings, rebuilt at build time.</p>
          <span class="topic-card-cta">Browse topic →</span>
        </a>`;
  }).join("\n        ");
  return `<section class="prerender-block" id="starting-points">
      <div class="section-heading"><div>
        <p class="eyebrow">STARTING POINTS</p>
        <h2>Browse the catalogue by topic</h2>
        <p class="subtle">Each topic is a saved search over the catalogue. Use the box above for anything else.</p>
      </div></div>
      <div class="video-grid">
        ${cards}
      </div>
    </section>`;
}

// Static twin of the app's topic sidebar: every topic with its count plus the
// sort doorways, so the served HTML has the same navigation as the hydrated app.
export function topicSidebarMarkup(topics) {
  // The static twin mirrors the React sidebar: intro, letter groups, accent
  // rail on the first topic, count pills and a jump-to-hub arrow per row.
  const slugOf = (t) => t.slug || String(t.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const sorted = [...topics].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const groups = new Map();
  for (const t of sorted) {
    const key = String(t.name).trim().charAt(0).toUpperCase().replace(/[^A-Z0-9]/, "#");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  const grouped = [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));

  const row = (t, first) => {
    const count = Number(t.count) || 0;
    const slug = slugOf(t);
    return `<li><a${first ? ' class="is-active"' : ""} href="/category/${esc(slug)}/"><span class="sidebar-topic-name">${esc(t.name)}</span>${count ? `<small>${formatCount(count)}</small>` : ""}</a><a class="sidebar-jump" href="/browse/${esc(slug)}/" title="Browse all ${esc(t.name)} listings" aria-label="Browse all ${esc(t.name)} listings" tabindex="-1">&#8599;</a></li>`;
  };

  let firstRow = true;
  const groupsHtml = grouped.map(([letter, list]) => {
    const rows = list.map((t) => { const html = row(t, firstRow); firstRow = false; return html; }).join("\n          ");
    return `<div class="sidebar-group"><span class="sidebar-letter" aria-hidden="true">${esc(letter)}</span><ul class="sidebar-list">\n          ${rows}\n        </ul></div>`;
  }).join("\n        ");

  const sorts = SORT_LINKS.map(([value, label]) =>
    `<li><a href="/videos/${encodeURIComponent(value)}/">${esc(label)}</a></li>`).join("\n        ");
  const collectionLinks = COLLECTIONS.map((c) =>
    `<li><a href="/category/${esc(c.slug)}/" title="Curated collection"><span class="sidebar-topic-name">${esc(c.name)}</span></a></li>`).join("\n        ");

  return `<aside class="topic-sidebar" aria-label="Topics">
      <div class="sidebar-intro"><span class="eyebrow">CATALOGUE</span><p>${topics.length} topics, refreshed with the catalogue. Pick one to filter the listings, or jump straight to its hub.</p></div>
      <p class="sidebar-heading">Browse by topic</p>
      ${groupsHtml}
      <p class="sidebar-heading">Collections</p>
      <ul class="sidebar-list sidebar-links">
        ${collectionLinks}
      </ul>
      <p class="sidebar-heading">Production</p>
      <ul class="sidebar-list sidebar-links">
        <li><a href="/"><span class="sidebar-dot"></span>All</a></li>
        <li><a href="/?production=professional"><span class="sidebar-dot"></span>Professional</a></li>
        <li><a href="/?production=homemade"><span class="sidebar-dot"></span>Homemade</a></li>
      </ul>
      <p class="sidebar-heading">Sort by</p>
      <ul class="sidebar-list sidebar-links">
        ${sorts}
      </ul>
      <p class="sidebar-heading">More</p>
      <ul class="sidebar-list sidebar-links">
        <li><a href="/browse">Browse all listings</a></li>
        <li><a href="/performers">Pornstars</a></li>
        <li><a href="/category/">All topics</a></li>
        <li><a href="/about.html">About &amp; linking</a></li>
        <li><a href="/report.html">Report content</a></li>
      </ul>
      <p class="sidebar-foot">18+ only · metadata from the original publishers</p>
    </aside>`;
}

export function topicLinksMarkup(topics) {
  // Carry the same class the app renders: the prerendered row and the hydrated
  // one are the same control, so they must be the same chip.
  return topics.map((t) => {
    if (t.slug) {
      const cls = t.isCollection ? "category-chip collection-chip" : "category-chip";
      const title = t.isCollection ? ' title="Curated collection"' : "";
      return `<a class="${cls}" href="/category/${esc(t.slug)}/"${title}>${esc(t.name)}</a>`;
    }
    return `<a class="category-chip" href="/?q=${encodeURIComponent(t.name)}">${esc(t.name)}</a>`;
  }).join("\n        ");
}

function editorialMarkup() {
  return `<section class="prerender-block content-sections" id="about-afterdark">
      <div class="section-heading"><div>
        <p class="eyebrow">ABOUT THIS SITE</p>
        <h2>What you are looking at</h2>
      </div></div>
      ${EDITORIAL.sections.map((s) => `<article class="content-section"><h3>${esc(s.heading)}</h3><p>${esc(s.body)}</p></article>`).join("\n      ")}
      <div class="faq-block"><h3>Questions</h3>
        ${EDITORIAL.faq.map((f) => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join("\n        ")}
      </div>
      <section class="welcome-block" id="welcome">
        <h3>${esc(EDITORIAL.welcome.heading)}</h3>
        <p>${esc(EDITORIAL.welcome.body)}</p>
      </section>
    </section>`;
}

// Catalogue-at-a-glance figures for the homepage, computed from the full
// stored archive pool (not the 24 baked listings): stored totals, the
// biggest topics, and the most-credited performers. The same object is
// embedded in #prerender-home-data so the hydrated app renders the identical
// section — original AfterDark organisation of third-party metadata, with
// every number traced to the archive it came from.
function homeStatsFor(listings, topics) {
  const starFreq = new Map();
  const topicSlugs = new Set();
  let newestAddedRaw = "";
  for (const v of listings) {
    for (const c of Array.isArray(v.categories) ? v.categories : []) {
      if (c?.slug) topicSlugs.add(c.slug);
    }
    for (const p of Array.isArray(v.pornstars) ? v.pornstars : []) {
      if (p?.name) starFreq.set(p.name, (starFreq.get(p.name) || 0) + 1);
    }
    if (v.added && String(v.added) > newestAddedRaw) newestAddedRaw = String(v.added);
  }
  const topPerformers = [...starFreq.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 6);
  return {
    storedListings: listings.length,
    topicCount: topicSlugs.size,
    performerCount: starFreq.size,
    newestAdded: newestAddedRaw ? formatListingDate(newestAddedRaw) || newestAddedRaw.slice(0, 10) : "",
    topTopics: (topics || [])
      .filter((t) => t?.slug && t?.name)
      .slice(0, 8)
      .map((t) => ({ name: t.name, slug: t.slug, count: Number(t.count) || 0 })),
    topPerformers,
  };
}

function archiveBrowseMarkup(stats, topics) {
  const s = stats && typeof stats === "object"
    ? stats
    : { storedListings: 0, topicCount: 0, performerCount: 0, newestAdded: "", topTopics: [], topPerformers: [] };
  const statsLine = s.storedListings
    ? `<p class="sub">The AfterDark archive currently stores ${s.storedListings.toLocaleString("en-US")} listings across ${s.topicCount} topics, credited to ${s.performerCount.toLocaleString("en-US")} performers. The archive is refreshed hourly from the provider catalogue and these pages are rebuilt nightly${s.newestAdded ? `; the newest stored listing was added to the provider catalogue on ${esc(s.newestAdded)}` : ""}.</p>`
    : "";
  const topicRows = s.topTopics?.length
    ? s.topTopics
    : (topics || []).slice(0, 8).map((t) => ({ name: t.name, slug: t.slug, count: Number(t.count) || 0 }));
  const topicPills = topicRows
    .filter((t) => t?.slug && t?.name)
    .map((t) => `<a class="category-chip" href="/category/${esc(t.slug)}/">${esc(t.name)}${t.count ? ` <small>(${formatCount(t.count)})</small>` : ""}</a>`)
    .join("\n          ");
  const collectionItems = COLLECTIONS
    .map((c) => `<li><a href="/category/${esc(c.slug)}/">${esc(c.name)}</a> — ${esc(c.blurb)}</li>`)
    .join("\n          ");
  const performerArticle = s.topPerformers?.length
    ? `<article class="content-section"><h3>Most-credited performers</h3>
          <p>The performers named on the most stored listings, drawn from listing credits rather than a directory ranking.</p>
          <div class="category-row">${s.topPerformers.map((p) => `<a class="category-chip" href="/performers/${esc(performerSlugOf(p.name))}/">${esc(p.name)}</a>`).join(" ")}<a class="category-chip" href="/performers">Performer directory →</a></div>
        </article>`
    : "";
  return `<section class="prerender-block" id="browse-archive">
      <div class="section-heading"><div>
        <p class="eyebrow">BROWSE THE ARCHIVE</p>
        <h2>Ways into the catalogue</h2>
      </div></div>
      ${statsLine}
      <div class="content-sections">
        <article class="content-section"><h3>By topic, with stored counts</h3>
          <p>The topics with the most listings in the stored archive. Counts describe what is baked into this site's static pages, which is a subset of the provider's whole catalogue.</p>
          <div class="category-row">
          ${topicPills}
          <a class="category-chip" href="/category/">All topics A–Z →</a>
          </div>
        </article>
        <article class="content-section"><h3>Curated collections</h3>
          <p>Hand-built shelves that union a few related catalogue searches into one deduplicated page, each with its own static hub.</p>
          <ul>
          ${collectionItems}
          </ul>
        </article>
        <article class="content-section"><h3>By length, type and recency</h3>
          <p>Quick ways into the live catalogue: <a href="/?duration=short">short clips (under 10 minutes)</a>, <a href="/?duration=medium">10–30 minutes</a>, <a href="/?duration=long">features (30+ minutes)</a>, <a href="/?production=homemade">homemade listings</a> or <a href="/?production=professional">professional listings</a> — or the static shelves of <a href="/videos/latest/">newest additions</a> and <a href="/videos/most-popular/">most popular</a>.</p>
        </article>
        ${performerArticle}
      </div>
    </section>`;
}

function shellBody(listings, topics, stats) {
  // Keep slugs so every sidebar and chip link points at a real hub page.
  topics = topics?.length ? topics : FALLBACK_CATEGORIES;
  const collectionTopics = COLLECTIONS.map((c) => ({ id: c.slug, name: c.name, slug: c.slug, count: 0, isCollection: true }));
  const grid = listings.length
    ? listingGridMarkup(listings)
    : topicCardsMarkup(topics);

  return `<div class="app-shell">
    <div class="notice">Adults only · Browse responsibly · <a href="#safety">Safety information</a></div>
    <header class="topbar">
      <a class="brand" href="/"><span class="brand-mark">AD</span><span>AFTER<span class="brand-accent">DARK</span><small>VIDEO DISCOVERY</small></span></a>
      <nav class="nav">
        <a href="/">Discover</a>
        ${liveNav}
        <a href="/browse">Browse</a>
        <a href="/performers">Pornstars</a>
        <a href="/category/">Topics</a>
        <a href="/saved">Saved</a>
      </nav>
      <form class="searchbar" action="/" method="get" role="search">
        <label class="visually-hidden" for="prerender-search">Search videos</label>
        <input id="prerender-search" name="q" type="search" placeholder="Search videos..." autocomplete="off"/>
        <button type="submit">Search</button>
      </form>
    </header>
    <div class="home-layout">
    <aside class="topic-sidebar-wrap">${topicSidebarMarkup(topics)}</aside>
    <main class="home-main">
      <section class="prerender-block category-section" id="topics">
        <div class="section-heading"><div>
          <p class="eyebrow">POPULAR TOPICS</p>
          <h1>${esc(SITE.homeH1)}</h1>
        </div></div>
        <div class="category-row" id="popular-topic-list">
        ${topicLinksMarkup(topics.slice(0, 14))}
        </div>
        <div class="collection-strip" id="curated-collections" aria-label="Curated collections">
          <span class="collection-strip-label">Curated collections:</span>
          <div class="category-row">
          ${topicLinksMarkup(collectionTopics)}
          </div>
        </div>
      </section>
      ${grid}
      ${archiveBrowseMarkup(stats, topics)}
      ${editorialMarkup()}
      <section class="prerender-block safety" id="safety">
        <div><h3>Adults-only access</h3>
          <p>This interface is intended for adults. Follow applicable local laws, platform terms and content-rights requirements. Do not upload, link to, or promote illegal, non-consensual or underage material. Report and remove any content that violates the provider's policies.</p>
        </div>
      </section>
    </main>
    </div>
    <footer>
      <a class="footer-brand" href="/">AFTER<span>DARK</span></a>
      <span>Independent discovery interface · Metadata supplied by a third-party API</span>
      <p class="footer-links"><a href="/category/">All topics</a> <a href="/browse/">Browse</a> <a href="/performers/">Pornstars</a> <a href="#safety">Safety</a> <a href="/about.html">About</a> <a href="/privacy.html">Privacy</a> <a href="/terms.html">Terms</a> <a href="/contact.html">Contact</a> <a href="/report.html">Report content</a></p>
    </footer>
  </div>`;
}

function homeJsonLd(listings) {
  const graph = [
    {
      "@type": "WebSite",
      "@id": `${BASE}/#website`,
      url: `${BASE}/`,
      name: SITE.name,
      description: SITE.description,
      inLanguage: "en",
      potentialAction: {
        "@type": "SearchAction",
        target: { "@type": "EntryPoint", urlTemplate: `${BASE}/?q={search_term_string}` },
        "query-input": "required name=search_term_string",
      },
    },
    {
      "@type": "FAQPage",
      "@id": `${BASE}/#faq`,
      mainEntity: EDITORIAL.faq.map((f) => ({
        "@type": "Question",
        name: f.q,
        acceptedAnswer: { "@type": "Answer", text: f.a },
      })),
    },
  ];
  if (listings.length) {
    graph.push({
      "@type": "ItemList",
      "@id": `${BASE}/#popular-listings`,
      name: "Popular listings at build time",
      numberOfItems: Math.min(listings.length, 24),
      itemListElement: [...listings].sort(byPopularity).slice(0, 24).map((v, i) => ({
        "@type": "ListItem",
        position: i + 1,
        url: `${BASE}${watchPath(v.id, v.title)}`,
        name: v.title,
      })),
    });
  }
  return { "@context": "https://schema.org", "@graph": graph };
}

const initialsOf = (name = "") => String(name).split(/\s+/).filter(Boolean).slice(0, 2)
  .map((part) => part[0].toUpperCase()).join("") || "?";

const hueOf = (name = "") => {
  let h = 0;
  for (let i = 0; i < name.length; i += 1) h = (h * 31 + name.charCodeAt(i)) % 360;
  return h;
};

export function performerGridMarkup(performers) {
  return performers.map((p) => `<li class="perf-card">
      ${p.thumb
        ? `<img class="perf-img" src="${esc(p.thumb)}" alt="${esc(p.name)} — performer thumbnail from a listing" loading="lazy" decoding="async">`
        : `<span class="perf-img perf-initials" style="background:linear-gradient(135deg,hsl(${hueOf(p.name)} 45% 32%),hsl(${(hueOf(p.name) + 40) % 360} 40% 20%))">${esc(initialsOf(p.name))}</span>`}
      <a href="/performers/${esc(String(p.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""))}/">${esc(p.name)}</a>
      ${p.videos ? `<small>${compact(p.videos)} listings · videos and photos</small>` : `<small>videos and photos</small>`}
    </li>`).join("\n      ");
}

async function findPopulatedCategorySlugs(slugs = []) {
  const populated = new Set();
  for (const slug of slugs) {
    if (!slug) continue;
    try {
      const html = await readFile(path.join(DIST, "category", slug, "index.html"), "utf8");
      if (/name="robots"\s+content="index,follow"/i.test(html)) populated.add(slug);
    } catch { /* optional in isolated tests */ }
  }
  return populated;
}

// /browse is a client-rendered catalogue view; without this it has no HTML at
// all. The static page explains what the browser does and pre-links the
// strongest topics, so it is indexable and useful with JavaScript off.
async function writeBrowsePage(topics, populatedHubs = new Set(), sortResults = []) {
  const canonical = `${BASE}/browse/`;
  const byCount = [...topics].sort((a, b) => (Number(b.count) || 0) - (Number(a.count) || 0));
  const hubLinks = (byCount.length ? byCount : topics).slice(0, 36).map((t) => {
    const slug = t.slug || String(t.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const href = populatedHubs.has(slug) ? `/category/${esc(slug)}/` : `/browse/${esc(slug)}/`;
    return `<li><a href="${href}">${esc(t.name)}${Number(t.count) ? `<small>${formatCount(t.count)}</small>` : ""}</a></li>`;
  }).join("\n        ");
  const populatedSection = populatedHubs.size
    ? `<h2 style="font-size:16px;margin:22px 0 8px">Featured topic hubs</h2>
<nav class="cat-index" aria-label="Featured topic hubs" style="display:flex;flex-wrap:wrap;gap:8px">
  ${byCount.filter((t) => populatedHubs.has(t.slug)).map((t) => `<a href="/category/${esc(t.slug)}/">${esc(t.name)}</a>`).join("\n  ")}
</nav>`
    : "";
  const populatedSorts = sortResults.filter((s) => s.populated);
  const sortSection = populatedSorts.length
    ? `<h2 style="font-size:16px;margin:22px 0 8px">Browse by ranking</h2>
<nav class="cat-index" aria-label="Ranked video collections" style="display:flex;flex-wrap;gap:8px">
  ${populatedSorts.map((s) => {
    const order = s.url.match(/\/videos\/([^/]+)\//)?.[1] || "";
    const label = SORTS.find(([v]) => v === order)?.[1] || order;
    return `<a href="/videos/${esc(order)}/">${esc(label)}</a>`;
  }).join("\n  ")}
</nav>`
    : "";
  const collectionLinks = COLLECTIONS.map((c) => `<a href="/category/${esc(c.slug)}/">${esc(c.name)}</a>`).join("\n  ");

  const html = shell({
    title: "Browse every listing — the full catalogue — AfterDark",
    description: "Browse the whole AfterDark catalogue in a dense, fast view: sixty listings at a time, with search, sort and production filters. Adults only, 18+.",
    canonical,
    body: `<main class="wrap">
<span class="eyebrow">Catalogue</span>
<h1>Browse every listing</h1>
<p class="sub">The homepage shows a handful of results. This view pulls the catalogue sixty listings at a time and keeps going, so you can move through it quickly instead of paging one screen at a time.</p>
<p class="sub">Search from the bar at the top, switch the sort order between newest, most popular, top rated and trending, or narrow by production. Each card opens a detail page here with the poster, running time, source link and related topics; the file itself stays with the original publisher.</p>
<div class="notice">18+ adults only. Titles, thumbnails and counts are third-party metadata. <a href="/report.html">Report content</a> · <a href="/">Back to discover</a></div>
<nav class="cat-index" aria-label="Explore AfterDark" style="display:flex;flex-wrap:wrap;gap:8px;margin:14px 0">
  <a href="/">Discover</a>
  <a href="/category/">All topics A–Z</a>
  <a href="/performers/">Pornstars</a>
  <a href="/live/">Live Cams</a>
  <a href="/about.html">About &amp; linking</a>
</nav>
${populatedSection}
${sortSection}
<h2 style="font-size:16px;margin:24px 0 8px">Curated collections</h2>
<nav class="cat-index" aria-label="Curated collections" style="display:flex;flex-wrap:wrap;gap:8px">
  ${collectionLinks}
</nav>
<h2 style="font-size:16px;margin:24px 0 6px">Start with a topic</h2>
<ul class="cat-index" style="list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:8px">
        ${hubLinks}
</ul>
<p class="sub" style="margin-top:20px"><a href="/browse">Open the live catalogue browser →</a> — it needs JavaScript, the topic links above do not.</p>
${breadcrumbScript([["Home", `${BASE}/`], ["Browse", canonical]])}
</main>`,
  });
  await mkdir(path.join(DIST, "browse"), { recursive: true });
  await writeFile(path.join(DIST, "browse", "index.html"), html);
  return (byCount.length ? byCount : topics).slice(0, 36).length;
}

async function writePerformersPage(performers, topics = [], populatedHubs = new Set()) {
  const canonical = `${BASE}/performers/`;
  const known = performers.length;
  const copy = [
    "The performer directory is read from the provider's public index, ordered by popularity. It is a name list: the endpoint publishes no profile photos, so the pictures shown on this site are thumbnails taken from listings the provider ties to that performer, and a card falls back to an initials tile when nothing resolves.",
    "Each card opens that performer's profile on this site, with their listings and pictures, and the source page stays one clearly labelled tap away. Nothing here is a claim about a person beyond the metadata the provider publishes: names, counts of listings and photos, and the performer's stated gender. If something is wrong or misattributed, use the report page.",
    "Profiles stored in the archive are baked into static pages in this build, so they carry their listings before any request is made. Every other profile is assembled the same way, live, from the listings the provider ties to that performer.",
  ];
  const populatedTopicLinks = populatedHubs.size
    ? `<h2 style="font-size:16px;margin:24px 0 8px">Explore topic hubs</h2>
<nav class="cat-index" aria-label="Topic hubs" style="display:flex;flex-wrap:wrap;gap:8px">
  ${topics.filter((t) => populatedHubs.has(t.slug)).slice(0, 24).map((t) => `<a href="/category/${esc(t.slug)}/">${esc(t.name)}</a>`).join("\n  ")}
  <a href="/category/">All topics A–Z</a>
</nav>`
    : `<nav class="cat-index" aria-label="Explore catalogue" style="display:flex;flex-wrap:wrap;gap:8px;margin:18px 0">
  ${COLLECTIONS.map((c) => `<a href="/category/${esc(c.slug)}/">${esc(c.name)}</a>`).join("\n  ")}
  <a href="/category/">All topics A–Z</a>
  <a href="/browse/">Browse catalogue</a>
  <a href="/live/">Live Cams</a>
</nav>`;
  const html = shell({
    title: "Pornstars — browse the adult performer directory — AfterDark",
    description: known
      ? `Browse ${known} performers from the adult catalogue directory, most popular first, with pictures drawn from listing thumbnails. Adults only, 18+.`
      : "The performer directory for the AfterDark adults-only catalogue, most popular first. Adults only, 18+.",
    canonical,
    robots: known ? "index,follow" : "noindex,follow",
    body: `<main class="wrap">
<span class="eyebrow">Directory</span>
<h1>Pornstars</h1>
<p class="sub">The catalogue's performer index, most popular first.</p>
${copy.map((c) => `<p class="sub">${esc(c)}</p>`).join("\n")}
<div class="notice">18+ adults only. Names and counts are third-party metadata; pictures are listing thumbnails, not official profile photos. <a href="/report.html">Report content</a> · <a href="/">Search the catalogue →</a></div>
${known
  ? `<h2 style="font-size:16px;margin:22px 0 4px">Most popular at build time</h2>
<ul class="perf-grid">
      ${performerGridMarkup(performers)}
</ul>
<p class="sub" style="margin-top:18px">This directory was stored when the page was last built; the live directory is longer and paginates 60 at a time. <a href="/performers">Open the live directory →</a></p>`
  : `<p class="sub">The directory could not be read when this page was last built, so no names are listed here. <a href="/performers">Open the live directory →</a></p>`}
${populatedTopicLinks}
<script type="application/json" id="prerender-performers-data">${ld({ performers: performers.map((p) => ({ id: p.id ?? null, name: p.name, thumb: p.thumb || "", miss: !p.thumb, checkedAt: p.checkedAt || 0 })) })}</script>
<script type="application/ld+json">${ld({
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "Performer directory",
    description: "Performer index for the AfterDark catalogue.",
    url: canonical,
    ...(known ? {
      mainEntity: {
        "@type": "ItemList",
        numberOfItems: known,
        itemListElement: performers.map((p, i) => ({
          "@type": "ListItem",
          position: i + 1,
          name: p.name,
          url: `${BASE}/performers/${String(p.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}/`,
        })),
      },
    } : {}),
  })}</script>
${breadcrumbScript([["Home", `${BASE}/`], ["Pornstars", canonical]])}
</main>`,
  });
  await mkdir(path.join(DIST, "performers"), { recursive: true });
  await writeFile(path.join(DIST, "performers", "index.html"), html);
  return { known, populated: known > 0, canonical };
}

// Static twin of a performer profile (/performers/<slug>/).
//
// The React page is the real interface; this document exists so the profile is
// readable (and indexable) before JavaScript runs, and so a crawler sees the
// videos, the pictures and the copy. Its markup mirrors what the app renders
// once hydrated: the same listings, the same thumbnails from the same provider
// URLs, the same explanation of what the pictures are.
function profileListingCard(v) {
  return `<a class="card" href="${esc(watchPath(v.id, v.title))}">
  ${v.default_thumb?.src ? `<img src="${esc(v.default_thumb.src)}" alt="${esc(listingImageAlt(v))}" loading="lazy">` : ""}
  <div class="body"><h2>${esc(v.title)}</h2>
  <small>${compact(v.views)} views${v.length_min ? ` · <span class="pill">${esc(v.length_min)}</span>` : ""}</small></div>
</a>`;
}

// Each collection has its own server-readable document, not a query facet.
// Orders the stored archive can answer honestly (by added date, views,
// rating and length) are ranked from the archive pool the homepage already
// loaded — no provider request. Only the trending windows, which the
// archive cannot express, still fetch live; without a pool every order
// falls back to the live fetch as before.
const POOL_SORTS = {
  "latest": (a, b) => String(b.added || "").localeCompare(String(a.added || "")),
  "most-popular": (a, b) => (Number(b.views) || 0) - (Number(a.views) || 0),
  "top-rated": (a, b) => (parseFloat(b.rate) || 0) - (parseFloat(a.rate) || 0),
  "longest": (a, b) => (Number(b.length_sec) || 0) - (Number(a.length_sec) || 0),
  "shortest": (a, b) => (Number(a.length_sec) || 0) - (Number(b.length_sec) || 0),
};
async function writeSortPages(archivePool = []) {
  return Promise.all(SORTS.map(async ([order, label]) => {
    let listings = [];
    const comparator = POOL_SORTS[order];
    if (comparator && archivePool.length) {
      listings = archivePool
        .filter((v) => v && v.id && (order !== "shortest" || Number(v.length_sec) > 0))
        .sort(comparator)
        .slice(0, 60);
    }
    if (!listings.length) {
      try {
        const params = new URLSearchParams({format: "json", query: "all", order, page: "1", per_page: "60", thumbs: "default"});
        const response = await fetch(`${process.env.AFTERDARK_API || "https://www.eporner.com/api/v2"}/video/search/?${params}`, {signal: AbortSignal.timeout(5000)});
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        listings = Array.isArray(data.videos) ? data.videos : [];
      } catch (error) {
        console.warn(`prerender: ${order} unavailable: ${error.message}`);
      }
    }
    const canonical = `${BASE}/videos/${order}/`;
    const populated = listings.length > 0;
    const description = `${label} videos in the AfterDark catalogue. Browse listings, search this collection and explore related topics. Adults only, 18+.`;
    const html = shell({title: `${label} videos — AfterDark`, description, canonical,
      robots: populated ? "index,follow" : "noindex,follow",
      body: `<main class="wrap"><span class="eyebrow">Video collection</span><h1>${esc(label)}</h1><p class="sub">${esc(description)}</p>
      <nav class="cat-index" aria-label="Video collections">${SORTS.map(([v,l]) => `<a href="/videos/${v}/">${esc(l)}</a>`).join(" ")} <a href="/category/">All topics</a> <a href="/browse/">Browse catalogue</a> <a href="/performers/">Pornstars</a> <a href="/live/">Live Cams</a></nav>
      <p class="sub">Ranked by the provider's ${esc(label.toLowerCase())} order. Live results refresh when you open the interactive catalogue.</p>
      <div class="grid">${listings.map(profileListingCard).join("\n")}</div>
      ${populated ? "" : '<p>Listings are temporarily unavailable. Try the interactive catalogue or return later.</p>'}
      <script type="application/ld+json">${ld({"@context":"https://schema.org", "@type":"CollectionPage", name:label, url:canonical, description,
        mainEntity:{"@type":"ItemList",itemListElement:listings.map((v,i)=>({"@type":"ListItem",position:i+1,url:`${BASE}${watchPath(v.id, v.title)}`,name:v.title}))}})}</script>${breadcrumbScript([["Home", `${BASE}/`], [label, canonical]])}</main>`});
    const dir = path.join(DIST, "videos", order);
    await mkdir(dir, {recursive:true});
    await writeFile(path.join(dir, "index.html"), html);
    return { url: canonical, populated };
  }));
}

/* ── Stored archive directory + profiles (videos-data branch) ───────────
 * Every profile the sweeper has stored earns a static page + sitemap
 * entry here, read straight from the archive; slugs come from the stored
 * directory file. Soft-fail throughout: a missing or unreachable file
 * just keeps that performer's live-only page. Opt out with
 * AFTERDARK_ARCHIVE_LISTINGS=0. */
const ARCHIVE_REPO = process.env.AFTERDARK_ARCHIVE_REPOSITORY || process.env.GITHUB_REPOSITORY || "steve7-7/After-Dark-";
const ARCHIVE_BASE = (process.env.AFTERDARK_ARCHIVE_URL ?? `https://raw.githubusercontent.com/${ARCHIVE_REPO}/videos-data/data/videos`).replace(/\/+$/, "");
const ARCHIVE_PROFILES_ENABLED = process.env.AFTERDARK_ARCHIVE_LISTINGS !== "0" && ARCHIVE_BASE !== "";
const ARCHIVE_HOME_ENABLED = ARCHIVE_PROFILES_ENABLED;

/** Stored performer directory entries {id, name, thumb, miss, checkedAt},
 * or [] when the archive is disabled/unreadable. */
async function fetchArchiveDirectory() {
  if (!ARCHIVE_PROFILES_ENABLED) return [];
  try {
    const res = await fetch(`${ARCHIVE_BASE}/performers/directory.json`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const rows = Array.isArray(data?.performers) ? data.performers : [];
    return rows
      .filter((p) => p && p.name)
      .map((p) => ({
        id: p.id ?? null,
        name: String(p.name),
        thumb: String(p.thumb || ""),
        miss: !p.thumb,
        checkedAt: Number(p.checkedAt) || 0,
      }));
  } catch {
    return [];
  }
}

/* Homepage listings straight from the stored archive: every month file on
 * the data branch, deduped, with topics counted from the rows' own stored
 * categories. This is what lets the homepage (and its JSON-LD) work without
 * live catalogue at build time — the top 24 by views are picked across
 * the whole stored catalogue. Throws only when the archive index itself
 * cannot be read; a bad month just yields fewer rows, and the caller
 * falls back to topic cards. */
const archiveRowToHomeListing = (row) => {
  const id = String(row?.id || "").trim();
  if (!/^[A-Za-z0-9]{11}$/.test(id) || !row?.title) return null;
  const hosted = hostedThumbSrc(row);
  if (hosted) hostedThumbById.set(id, hosted);
  const hostedMedia = hostedMediaSrc(row);
  if (hostedMedia) hostedMediaById.set(id, hostedMedia);
  return {
    id,
    title: String(row.title).slice(0, 160),
    keywords: String(row.keywords || "").slice(0, 400),
    categories: filterSafeTopics(Array.isArray(row.categories) ? row.categories : [])
      .map((c) => ({ name: String(c.name), slug: String(c.slug) }))
      .filter((c) => c.slug),
    added: String(row.added || "").replace(" ", "T").slice(0, 19),
    length_min: row.length_min || "",
    length_sec: Number(row.length_sec) || 0,
    views: Number(row.views) || 0,
    rate: row.rate || "",
    url: row.url || "",
    embed: row.embed || "",
    pornstars: Array.isArray(row.pornstars) ? row.pornstars : [],
    quality: row.quality && typeof row.quality === "object" ? row.quality : null,
    thumbFile: row.thumbFile || "",
    mediaFile: row.mediaFile || "",
    mediaKind: row.mediaKind || "",
    mediaBytes: Number(row.mediaBytes) || 0,
    mediaStatus: row.mediaStatus || "",
    mediaUrl: hostedMediaSrc(row) || "",
    default_thumb: { src: hostedThumbSrc(row) || row.thumb || row.default_thumb?.src || "" },
  };
};

async function fetchArchiveHomeListings() {
  const fetchArchiveFile = async (pathname) => {
    const res = await fetch(`${ARCHIVE_BASE}/${pathname}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`archive ${pathname} -> HTTP ${res.status}`);
    return res.json();
  };
  const index = await fetchArchiveFile("index.json");
  const months = Object.keys(index?.months || {}).sort();
  const byId = new Map();
  for (let i = 0; i < months.length; i += 8) {
    const payloads = await Promise.all(
      months.slice(i, i + 8).map((m) => fetchArchiveFile(`month-listings/${m}.json`).catch(() => null)),
    );
    for (const payload of payloads) {
      for (const row of Array.isArray(payload?.listings) ? payload.listings : []) {
        const video = archiveRowToHomeListing(row);
        if (video && !byId.has(video.id)) byId.set(video.id, video);
      }
    }
  }
  const listings = [...byId.values()];
  const topicCounts = new Map();
  for (const v of listings) {
    for (const c of v.categories) {
      const entry = topicCounts.get(c.slug) || { name: c.name, slug: c.slug, count: 0 };
      entry.count += 1;
      topicCounts.set(c.slug, entry);
    }
  }
  const topics = [...topicCounts.values()]
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 30)
    .map((t) => ({ id: t.slug, name: t.name, slug: t.slug, count: t.count }));
  return { listings, topics };
}

const performerSlugOf = (name = "") =>
  String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80).replace(/-+$/, "");

async function fetchArchiveProfiles(slugs) {
  if (!ARCHIVE_PROFILES_ENABLED || !slugs.length) return [];
  const out = new Array(slugs.length).fill(null);
  let next = 0;
  const workers = Array.from({ length: Math.min(8, slugs.length) }, async () => {
    while (next < slugs.length) {
      const i = next++;
      try {
        const res = await fetch(`${ARCHIVE_BASE}/performers/profiles/${slugs[i]}.json`, {
          headers: { Accept: "application/json" },
          signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) continue;
        const data = await res.json();
        if (data?.name && Array.isArray(data.listings) && data.listings.length) {
          out[i] = { ...data, slug: String(data.slug || slugs[i]) };
        }
      } catch {
        // Soft-fail per profile (see header comment above).
      }
    }
  });
  await Promise.all(workers);
  return out.filter(Boolean);
}

async function writePerformerProfilePages(profiles) {
  const urls = [];
  for (const p of profiles) {
    if (!p?.slug || !p?.name) continue;
    const canonical = `${BASE}/performers/${p.slug}/`;
    // Archive rows carry `thumb`; normalise to default_thumb for the cards.
    const listings = (Array.isArray(p.listings) ? p.listings : []).map((v) => ({
      ...v,
      default_thumb: v.default_thumb?.src ? v.default_thumb : { src: hostedThumbSrc(v) || hostedThumbById.get(String(v.id || "")) || v.thumb || "" },
    }));
    const photos = listings.map((v) => v.default_thumb?.src).filter(Boolean);
    const topics = Array.isArray(p.topics) ? p.topics : [];
    // Embedded for the SPA profile (readPrerenderProfileData): the same
    // stored profile the static markup above was built from.
    const profileData = {
      id: p.id ?? null,
      name: p.name,
      slug: p.slug,
      gender: p.gender || "",
      videos: Number(p.videos) || 0,
      photos: Number(p.photos) || 0,
      url: p.url || "",
      topics,
      listings: listings.map((v) => ({
        id: v.id,
        title: v.title || "",
        keywords: v.keywords || "",
        categories: Array.isArray(v.categories) ? v.categories : [],
        views: Number(v.views) || 0,
        rate: v.rate || "",
        length_min: v.length_min || "",
        length_sec: Number(v.length_sec) || 0,
        added: v.added || "",
        url: v.url || "",
        embed: v.embed || "",
        pornstars: Array.isArray(v.pornstars) ? v.pornstars : [],
        quality: v.quality && typeof v.quality === "object" ? v.quality : null,
        thumb: v.default_thumb?.src || "",
        mediaUrl: v.mediaUrl || hostedMediaSrc(v) || hostedMediaById.get(String(v.id || "")) || "",
      })),
    };
    const facts = [
      p.gender ? `${p.gender === "male" ? "Male" : "Female"} performer` : "",
      p.videos ? `${compact(p.videos)} listings` : "",
      p.photos ? `${compact(p.photos)} photo sets` : "",
    ].filter(Boolean);
    const title = `${p.name} — videos and photos — AfterDark`;
    const description = `${p.name}: ${listings.length} listings and ${photos.length} pictures on AfterDark, with every listing playing on this site. ${facts.join(", ")}. Adults only, 18+.`.slice(0, 190);

    const html = shell({
      title, description, canonical,
      image: photos[0],
      body: `<main class="wrap">
<p><a href="/performers">← All performers</a></p>
<span class="eyebrow">Performer profile</span>
<h1>${esc(p.name)}</h1>
<div class="meta-row">${facts.map((f) => `<span>${esc(f)}</span>`).join("")}</div>
<div class="notice">18+ adults only. Names, counts and thumbnails are third-party metadata. Pictures are listing thumbnails and frames sampled from those listings, not official profile albums. <a href="/report.html">Report content</a> · <a href="/performers">Back to the directory</a></div>
${
  photos.length
    ? `<h2 style="font-size:16px;margin:22px 0 4px">Photos</h2>
<p class="sub">${photos.length} picture${photos.length === 1 ? "" : "s"} from ${p.name}'s listings. The live page opens them in a full-screen gallery; this static page shows the same thumbnails.</p>
<ul class="perf-grid">${photos.slice(0, 12).map((src, i) => `<li class="perf-card"><img class="perf-img" src="${esc(src)}" alt="${esc(p.name)} — listing photo ${i + 1}" loading="lazy" decoding="async"></li>`).join("\n")}</ul>`
    : `<p class="sub">No listing thumbnails were available for this performer when the page was built.</p>`
}
<h2 style="font-size:16px;margin:26px 0 4px">Videos</h2>
<p class="sub">Every listing below opens on AfterDark, where it plays in-page.</p>
<div class="grid">${listings.map(profileListingCard).join("\n") || "<p class=\"sub\">No listings matched this performer at build time.</p>"}</div>
${
  topics.length
    ? `<h2 style="font-size:16px;margin:26px 0 4px">Recurring topics</h2>
<div class="kw">${topics.map((t) => `<a href="/category/${esc(String(t.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""))}/">${esc(t.name)}</a>`).join("")}</div>`
    : ""
}
<nav class="cat-index" aria-label="Explore catalogue" style="display:flex;flex-wrap:wrap;gap:8px;margin:22px 0 12px">
  <a href="/performers/">All performers</a>
  <a href="/category/">All topics A–Z</a>
  <a href="/browse/">Browse catalogue</a>
</nav>
<p class="sub" style="margin-top:24px">Listings are matched to ${esc(p.name)} by the provider's own tags — the listing's performer list names them exactly, or its title does. That is stricter than a keyword search, which is why the page can be shorter than the search total. ${p.url ? `The performer's <a href="${esc(p.url)}" rel="noreferrer nofollow">page at the source</a> is the one hand-off on this page.` : ""}</p>
<script type="application/json" id="prerender-profile-data">${ld(profileData)}</script>
<script type="application/ld+json">${ld({
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "ProfilePage",
          url: canonical,
          name: title,
          description,
          about: { "@type": "Person", name: p.name },
          isPartOf: { "@type": "WebSite", name: SITE.name, url: `${BASE}/` },
        },
        {
          "@type": "ItemList",
          name: `${p.name} listings`,
          numberOfItems: listings.length,
          itemListElement: listings.map((v, i) => ({
            "@type": "ListItem", position: i + 1, url: `${BASE}${watchPath(v.id, v.title)}`, name: v.title,
          })),
        },
      ],
    })}</script>
${breadcrumbScript([["Home", `${BASE}/`], ["Pornstars", `${BASE}/performers/`], [p.name, canonical]])}
</main>`,
    });
    const dir = path.join(DIST, "performers", p.slug);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "index.html"), html);
    urls.push(canonical);
  }
  return { count: urls.length, urls };
}

// Use the built Vite document, not the static-only catalogue shell. A direct
// request must still mount the app and run the age gate. Neither this build
// nor the sitemap touches the feed, room names, player URLs or thumbnails.
// /live/ is the indexable directory landing page; /live/room/ is a dynamic
// query shell (?user=...) so it is marked noindex,follow and omitted from sitemap.xml.
async function writeLivePages(template, rootPattern) {
  for (const page of [LIVE_DIRECTORY, LIVE_ROOM]) {
    const { path: route, title, description } = page;
    const isRoom = route === LIVE_ROOM.path;
    const canonical = BASE + route;
    const robots = isRoom
      ? '<meta name="robots" content="noindex,follow">'
      : '<meta name="robots" content="index,follow,max-image-preview:large">';
    const extraCopy = isRoom
      ? `<p>${esc(description)}</p><noscript>JavaScript and age confirmation are required to check room availability.</noscript><p><a href="/live/">Browse live rooms</a> · <a href="/">Back to discover</a></p>`
      : `<p>${esc(description)}</p>
        <p>Browse public adult live rooms by broadcaster name, tag, spoken language or category filter after confirming you are 18 or older. Rooms refresh while the page is visible and disappear as soon as a host goes offline. AfterDark never records broadcasts; rooms are supplied by the third-party provider when available.</p>
        <p>Individual room pages are deliberately kept out of the sitemap: a room exists only while its host is broadcasting, so a static listing would point at an empty shell most of the day. This directory page is the stable address to bookmark — the live catalogue itself loads in the app once the 18+ confirmation is accepted. For recorded video, the <a href="/category/">topic hubs</a> and the <a href="/browse/">catalogue browser</a> are the indexable side of the site.</p>
        <p>Adults only (18+ or age of majority where you live). See <a href="/privacy.html#live">Privacy information</a> and <a href="/report.html#live">how to report a room</a>.</p>
        <noscript>JavaScript and age confirmation are required to load live rooms.</noscript>
        <p><a href="/">Back to discover</a> · <a href="/category/">All topics</a></p>`;
    // The template is the Vite homepage shell, which carries the
    // homepage's own canonical/robots/og:url. Strip all of those globally
    // and inject exactly one correct set for this page — replace-first
    // surgery would leak a homepage tag if the template ever gained a
    // second one.
    let html = template
      .replace(/<link\b[^>]*\brel=["']canonical["'][^>]*>/gi, "")
      .replace(/<meta\b[^>]*\bname=["']robots["'][^>]*>/gi, "")
      .replace(/<meta\b[^>]*\bproperty=["']og:url["'][^>]*>/gi, "")
      .replace(/<title>.*?<\/title>/, `<title>${title} — AfterDark</title>`)
      .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${esc(description)}">`)
      .replace(/<meta property="og:description"[^>]*>/, `<meta property="og:description" content="${esc(description)}">`)
      .replace(/<meta property="og:title"[^>]*>/, `<meta property="og:title" content="${title} — AfterDark">`)
      .replace("</head>", `${robots}\n<link rel="canonical" href="${canonical}">\n<meta property="og:url" content="${canonical}">\n</head>`)
      .replace(rootPattern, `<div id="root"><main class="app-shell live-page"><h1>${title}</h1>\n        ${extraCopy}</main></div>`);
    html = ensureAdultRating(html).html;
    const dir = path.join(DIST, route);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "index.html"), html);
  }
}

// GitHub Pages serves this document with a real 404 status for unknown paths.
// Keep the SPA shell for visitors without claiming that an arbitrary missing
// URL is the homepage. The HTTP 404 still distinguishes it from real pages.
function notFoundShell(html) {
  const tag = '<meta name="robots" content="index,follow,max-image-preview:large">';
  // Strip every canonical/robots/og:url first (globally), then inject the
  // single intended robots directive — replace-first surgery would leak a
  // second tag if the source template ever gained one.
  const fallback = html
    .replace(/<link\b[^>]*\brel=["']canonical["'][^>]*>/gi, "")
    .replace(/<meta\b[^>]*\bproperty=["']og:url["'][^>]*>/gi, "")
    .replace(/<meta\b[^>]*\bname=["']robots["'][^>]*>/gi, "")
    .replace(/<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<script\b[^>]*\bid=["']prerender-home-data["'][^>]*>[\s\S]*?<\/script>/gi, "");
  return fallback.includes("</head>") ? fallback.replace("</head>", `${tag}\n</head>`) : `${tag}\n${fallback}`;
}

// Static legal/contact pages live in public/ and are copied to dist/ by Vite.
// Ensure every one carries <meta name="rating" content="adult">, and hold back
// any page that still contains unfinished template placeholders from indexing
// and from sitemap.xml until real operator details are filled in.
async function normaliseStaticPages() {
  const candidates = ["/about.html", "/privacy.html", "/terms.html", "/contact.html", "/report.html"];
  const indexable = [];
  const excluded = [];
  for (const route of candidates) {
    const fileName = route.slice(1);
    const distPath = path.join(DIST, fileName);
    const publicPath = path.join(ROOT, "public", fileName);
    let distHtml = null;
    let publicHtml = null;
    try { distHtml = await readFile(distPath, "utf8"); } catch { /* optional in isolated tests */ }
    try { publicHtml = await readFile(publicPath, "utf8"); } catch { /* optional */ }
    const activeHtml = distHtml ?? publicHtml;
    if (!activeHtml) continue;

    if (distHtml !== null) {
      let updated = ensureAdultRating(distHtml).html;
      if (hasTemplatePlaceholders(updated)) {
        updated = setRobotsMeta(updated, "noindex,follow");
      }
      if (updated !== distHtml) await writeFile(distPath, updated);
    }

    if (isIndexableStaticPage(activeHtml)) {
      indexable.push(`${BASE}${route}`);
    } else {
      excluded.push(`${BASE}${route}`);
    }
  }
  return { indexable, excluded };
}

async function main() {
  const indexFile = path.join(DIST, "index.html");
  let html;
  try {
    html = await readFile(indexFile, "utf8");
  } catch {
    console.error("prerender: dist/index.html not found — run vite build first");
    process.exitCode = 1;
    return;
  }

  // Verification tags and the explicit-content adult rating must be in <head>.
  const guarded = ensureVerificationTags(html);
  html = guarded.html;
  if (guarded.added.length) {
    console.warn(
      "prerender: restored missing verification tag(s) in dist/index.html: " +
        guarded.added.map((tag) => tag.name).join(", "),
    );
  }
  const rated = ensureAdultRating(html);
  html = rated.html;
  if (rated.added) {
    console.warn('prerender: restored missing <meta name="rating" content="adult"> in dist/index.html');
  }

  hostedThumbSet = await collectThumbFiles(path.join(DIST, "thumbs"));
  if (hostedThumbSet.size) {
    console.log(`prerender: ${hostedThumbSet.size} hosted thumbnails available under /thumbs/`);
  }

  // Homepage listings come from the stored archive itself; when it is
  // unreadable or empty the shell falls back to topic cards.
  let listings = [];
  let homeTopics = FALLBACK_CATEGORIES;
  if (ARCHIVE_HOME_ENABLED) {
    try {
      const archivedHome = await fetchArchiveHomeListings();
      if (archivedHome.listings.length) {
        listings = archivedHome.listings;
        if (archivedHome.topics.length) homeTopics = archivedHome.topics;
        console.log(`prerender: homepage listings from stored archive (${archivedHome.listings.length} stored listings; top 24 shown)`);
      }
    } catch (err) {
      console.warn(`prerender: stored archive homepage listings unavailable (${err.message}); using topic cards`);
    }
  }
  const homeStats = homeStatsFor(listings, homeTopics);
  const body = shellBody(listings, homeTopics, homeStats);

  // Replace Vite's empty mount node with prerendered markup. React mounts over
  // this same node, and #prerender-home-data lets React preserve the baked
  // listings/topics across hydration instead of flashing "0 listings available".
  const rootPattern = /<div id="root">\s*<\/div>/;
  if (!rootPattern.test(html)) {
    console.error('prerender: could not find <div id="root"></div> in dist/index.html');
    process.exitCode = 1;
    return;
  }
  await writeLivePages(html, rootPattern);
  const prerenderHomeData = {
    stats: homeStats,
    listings: [...listings].sort(byPopularity).slice(0, 24).map((v) => ({
      id: v.id,
      title: v.title,
      keywords: v.keywords || "",
      added: v.added || "",
      length_min: v.length_min || "",
      length_sec: v.length_sec || 0,
      views: v.views || 0,
      rate: v.rate || "",
      url: v.url || "",
      embed: v.embed || "",
      categories: Array.isArray(v.categories) ? v.categories : [],
      pornstars: Array.isArray(v.pornstars) ? v.pornstars : [],
      quality: v.quality && typeof v.quality === "object" ? v.quality : null,
      thumb: v.default_thumb?.src || "",
      mediaUrl: v.mediaUrl || hostedMediaSrc(v) || "",
    })),
    topics: [
      ...homeTopics.slice(0, 24).map((t) => ({
        id: t.id || t.slug,
        name: t.name,
        slug: t.slug || String(t.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
        count: Number(t.count) || 0,
      })),
      ...COLLECTIONS.map((c) => ({
        id: c.slug,
        name: c.name,
        slug: c.slug,
        count: 0,
        isCollection: true,
      })),
    ],
  };
  html = html.replace(
    rootPattern,
    `<div id="root">${body}</div>\n    <script type="application/json" id="prerender-home-data">${ld(prerenderHomeData)}</script>`,
  );

  // The homepage is no longer client-rendered only: advertise the real content.
  const jsonLd = `<script type="application/ld+json">${ld(homeJsonLd(listings))}</script>`;
  const noscript = `<noscript><p>JavaScript is required for live search and saved listings. The topic links and listing samples on this page work without it.</p></noscript>`;

  html = html
    .replace("</head>", `${jsonLd}\n  </head>`)
    .replace("<body>", `<body>\n    ${noscript}`);

  await writeFile(indexFile, html);

  // 404 fallback: GitHub Pages serves 404.html for unknown paths. It must carry
  // the same prerendered shell so SPA deep links still render something useful,
  // but not the homepage's canonical or structured data.
  await writeFile(path.join(DIST, "404.html"), notFoundShell(html));

  // Prerendered performer directory page: /performers is otherwise purely
  // client-rendered, so it needs its own static HTML to be indexable.
  const browseTopics = homeTopics;
  const populatedHubs = await findPopulatedCategorySlugs(browseTopics.map((t) => t.slug));
  const sortResults = await writeSortPages(listings);

  const browseLinks = await writeBrowsePage(browseTopics, populatedHubs, sortResults);
  console.log(`prerender: /browse written with ${browseLinks} topic links`);

  const archiveDirectory = await fetchArchiveDirectory();
  const performerInfo = await writePerformersPage(archiveDirectory, browseTopics, populatedHubs);
  console.log(`prerender: /performers written with ${performerInfo.known} performers`);

  const archiveSlugs = archiveDirectory
    .map((p) => performerSlugOf(p.name))
    .filter(Boolean);
  const archiveProfiles = await fetchArchiveProfiles(archiveSlugs);
  const profileInfo = await writePerformerProfilePages(archiveProfiles);
  console.log(`prerender: ${profileInfo.count} performer profile pages written (from ${archiveProfiles.length} stored archive profiles)`);

  const staticPagesInfo = await normaliseStaticPages();

  // robots.txt is owned by generate-seo.mjs (which runs first); only report on
  // it here so the crawl directives cannot be clobbered by a later step.
  const additions = [
    { loc: `${BASE}/` },
    { loc: `${BASE}/browse/` },
    ...staticPagesInfo.indexable.map((loc) => ({ loc })),
    ...(performerInfo.populated ? [{ loc: performerInfo.canonical }] : []),
    ...profileInfo.urls.map((loc) => ({ loc })),
    ...sortResults.filter((s) => s.populated).map((s) => ({ loc: s.url })),
    // /live/ is the directory landing page; /live/room/ is a dynamic query shell
    // and is intentionally excluded from sitemap.xml.
    { loc: `${BASE}${LIVE_DIRECTORY.path}` },
  ];
  const removals = [
    `${BASE}${LIVE_ROOM.path}`,
    ...(performerInfo.populated ? [] : [performerInfo.canonical]),
    ...sortResults.filter((s) => !s.populated).map((s) => s.url),
    ...staticPagesInfo.excluded,
  ];
  const sitemapPath = path.join(DIST, "sitemap.xml");
  let sitemapUrls = [];
  try {
    let xml = await readFile(sitemapPath, "utf8");
    xml = removeSitemapUrls(xml, removals);
    xml = appendSitemapUrls(xml, additions);
    await writeFile(sitemapPath, xml);
    sitemapUrls = [...xml.matchAll(/<url>\s*<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  } catch {
    sitemapUrls = [`${BASE}/`];
  }

  console.log(`prerender: homepage written (${listings.length} listings, ${body.length} bytes of markup)`);
  console.log(`prerender: ${sitemapUrls.length} sitemap URLs present`);
}

main().catch((err) => {
  console.error(`prerender: failed (${err.message})`);
  process.exitCode = 1;
});
